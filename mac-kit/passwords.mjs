import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const has = (text, line) => new RegExp(`^${line}`, "m").test(text);
const failures = (side, text, part) => [...text.matchAll(/^FAIL +(.*)$/gm)].map(([, line]) => line).filter((line) => line.startsWith(`${part}: `) || !/^(edit|offer): /.test(line)).map((line) => `${side}: ${line}`);
const settle = (problems) => ({ result: problems.length ? "FAILED" : "PASSED", problems });
export function editVerdict(before, after) {
  if (has(before, "NOT TESTED +edit: ") || has(after, "NOT TESTED +edit: ")) {
    const problems = [...failures("before", before, "edit"), ...failures("after", after, "edit")];
    return { result: problems.length ? "FAILED" : "NOT TESTED", problems };
  }
  const problems = failures("after", after, "edit");
  const started = "PASS +edit: the entry shows the old password and a fresh login form gets it";
  if (!has(before, started)) problems.push("before: the check didn't get as far as the edit, so it proves nothing", ...failures("before", before, "edit"));
  else if (!has(before, "FAIL +edit: after it a fresh login form gets the old password")) problems.push("before: the login form didn't keep the old password: THE BUG WASN'T REPRODUCED");
  for (const line of ["the entry shows the old password and a fresh login form gets it", "after it a fresh login form gets the new password", "the reopened entry shows the new password"]) if (!has(after, `PASS +edit: ${line}`)) problems.push(`after: no "${line}"`);
  return settle(problems);
}
export function offerVerdict(before, after) {
  const problems = [];
  for (const [side, text] of [["before", before], ["after", after]]) {
    const failed = failures(side, text, "offer");
    problems.push(...failed);
    if (!failed.length && !has(text, "PASS +offer: ")) problems.push(`${side}: the offer step gave no result`);
  }
  return settle(problems);
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const read = (side) => { const file = join(process.argv[2], `password-${side}.txt`); return existsSync(file) ? readFileSync(file, "utf8") : ""; };
  const [before, after] = [read("before"), read("after")];
  const says = {
    EDIT: { PASSED: "nightly.5 kept the old password and nightly.6 took the new one", "NOT TESTED": "no password was edited. The Linux run stays the proof" },
    OFFER: { PASSED: "nightly.5 and nightly.6 both offer to update the saved login" },
  };
  for (const [name, { result, problems }] of [["EDIT", editVerdict(before, after)], ["OFFER", offerVerdict(before, after)]]) {
    for (const problem of problems) console.log(`PROBLEM ${name.toLowerCase()}, ${problem}`);
    console.log(`${name} RESULT: ${result}${says[name][result] ? `, ${says[name][result]}` : ""}`);
  }
}
