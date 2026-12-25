import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { loadCatalog } from "../packages/meta-plugin/src/catalog.ts";
import { bundledCatalogPath } from "../packages/meta-plugin/src/config.ts";
import { applyAction, emptyProfile, pluginsForDomain, profileDescription } from "../packages/meta-plugin/src/profile.ts";

test("fixture catalog exposes shared/domain capabilities and resolved pi package entries", () => {
  const catalog = loadCatalog(bundledCatalogPath());
  assert.equal(catalog.plugins.length, 11);
  const ids = catalog.plugins.map((p) => p.id);
  assert.ok(ids.includes("shared-verifier"));
  assert.ok(ids.includes("coding-tests"));
  assert.ok(ids.includes("blender-scene-tools"));
  for (const plugin of catalog.plugins) {
    assert.ok(plugin.capabilities.length > 0);
    for (const version of plugin.versions) {
      assert.equal(existsSync(version.sourcePath), true, `${plugin.id}@${version.version} source missing`);
      assert.ok(version.extensionPath, `${plugin.id}@${version.version} extension missing`);
      assert.equal(existsSync(version.extensionPath!), true);
    }
  }
});

test("applyAction supports joint CREATE/UPGRADE/DELETE with validation", () => {
  const catalog = loadCatalog(bundledCatalogPath());
  const base = emptyProfile();
  const created = applyAction(
    base,
    {
      subset: ["shared-verifier", "coding-tests", "math-verifier"],
      operations: [
        { pluginId: "shared-verifier", op: "CREATE", version: "1.0.0" },
        { pluginId: "coding-tests", op: "CREATE", version: "1.0.0" },
        { pluginId: "math-verifier", op: "CREATE", version: "1.0.0" },
      ],
    },
    catalog,
  );
  assert.equal(created.ok, true);
  assert.equal(created.profile.plugins["coding-tests"]!.version, "1.0.0");
  const upgraded = applyAction(
    created.profile,
    {
      subset: ["coding-tests", "shared-verifier"],
      operations: [
        { pluginId: "coding-tests", op: "UPGRADE", version: "1.1.0" },
        { pluginId: "math-verifier", op: "DELETE" },
        { pluginId: "shared-verifier", op: "CREATE", version: "1.1.0" },
      ],
    },
    catalog,
  );
  assert.equal(upgraded.ok, false, "CREATE on active plugin must fail");
  const valid = applyAction(
    created.profile,
    {
      subset: ["coding-tests", "math-verifier"],
      operations: [
        { pluginId: "coding-tests", op: "UPGRADE", version: "1.1.0" },
        { pluginId: "math-verifier", op: "DELETE" },
      ],
    },
    catalog,
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.profile.plugins["coding-tests"]!.version, "1.1.0");
  assert.equal(valid.profile.plugins["math-verifier"], undefined);
  assert.match(profileDescription(valid.profile), /coding-tests@1\.1\.0/);

  const all = applyAction(
    base,
    { subset: catalog.plugins.map((p) => p.id), operations: catalog.plugins.map((p) => ({ pluginId: p.id, op: "CREATE" as const, version: p.versions[0]!.version })) },
    catalog,
  );
  assert.equal(all.ok, false, "cannot modify all candidate plugins in one round");
  const domainActive = pluginsForDomain(valid.profile, catalog, "coding").map((e) => e.plugin.id);
  assert.ok(domainActive.includes("coding-tests"));
  assert.equal(pluginsForDomain(valid.profile, catalog, "robot").some((e) => e.plugin.id === "coding-tests"), false);
});
