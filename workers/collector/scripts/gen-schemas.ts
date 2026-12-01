// schemas/*.json を src/schema.ts から書き出す。列を変えたら実行する
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNS_COLUMNS, SHARD_RESULTS_COLUMNS, STORE_SNAPSHOTS_COLUMNS } from "../src/schema.ts";

const files = { "store_snapshots": STORE_SNAPSHOTS_COLUMNS, "runs": RUNS_COLUMNS, "shard_results": SHARD_RESULTS_COLUMNS };
for (const [name, cols] of Object.entries(files)) {
	writeFileSync(join(import.meta.dirname, `../schemas/${name}.json`), `${JSON.stringify(cols, null, 2)}\n`);
}
