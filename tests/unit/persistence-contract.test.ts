/**
 * JsonlPersistence 契约验证（Batch 0-C）
 *
 * 断言本体在 tests/helpers/persistence-contract-suite.ts（面向契约，11 条含多写者场景）；
 * 本文件只提供 JSONL 实现的实例化。未来 SQLite Adapter 新建一个同构文件即可。
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { JsonlPersistence } from "../../src/persistence/jsonl-persistence.js";
import { runPersistenceContractSuite } from "../helpers/persistence-contract-suite.js";

runPersistenceContractSuite({
  name: "JsonlPersistence",
  make() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "persistence-contract-"));
    return { p: new JsonlPersistence({ baseDir: base }), cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
  },
});
