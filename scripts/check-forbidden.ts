// Fails when a file in the repository names a word that must stay out of this
// public project. The words are base64 encoded so that this file does not trip
// its own check. `repos/` holds vendored upstream sources and is skipped.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const FORBIDDEN_BASE64 = ["aHVua2Vtb2xsZXI=", "aHVua2Vtw7ZsbGVy", "aHVua2U=", "aGtt", "aHVua2Vtb2xsZXJidg=="]

const forbidden = FORBIDDEN_BASE64.map((word) => Buffer.from(word, "base64").toString("utf8"))

const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".", ":(exclude)repos"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
)
  .split("\0")
  .filter((file) => file !== "" && !file.startsWith("repos/"))

const findings: Array<string> = []

for (const file of files) {
  let bytes: Buffer
  try {
    bytes = readFileSync(file)
  } catch {
    continue
  }
  if (bytes.includes(0)) continue
  const lines = bytes.toString("utf8").toLowerCase().split("\n")
  lines.forEach((line, index) => {
    for (const word of forbidden) {
      if (line.includes(word)) findings.push(`${file}:${index + 1} contains a forbidden word (${word.length} letters)`)
    }
  })
  for (const word of forbidden) {
    if (file.toLowerCase().includes(word)) findings.push(`${file}: the path contains a forbidden word`)
  }
}

if (findings.length > 0) {
  console.error(`Forbidden words found in ${findings.length} place(s):`)
  for (const finding of findings) console.error(`  ${finding}`)
  process.exit(1)
}

console.log(`No forbidden words in ${files.length} files outside repos/.`)
