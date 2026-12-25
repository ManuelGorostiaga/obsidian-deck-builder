import esbuild from "esbuild";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const outFile = path.join(os.tmpdir(), `deck-builder-tests-${Date.now()}.mjs`);

await esbuild.build({
	entryPoints: ["tests/deck-model.test.ts"],
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node20",
	outfile: outFile
});

try {
	const result = spawnSync(process.execPath, ["--test", outFile], {
		stdio: "inherit"
	});
	process.exitCode = result.status ?? 1;
} finally {
	if (fs.existsSync(outFile)) {
		fs.unlinkSync(outFile);
	}
}
