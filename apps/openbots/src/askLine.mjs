// One line typed at the terminal, for the CLI's questions ([Y/n], a path typed back). An end of
// input (Ctrl-D, or a closed pipe) answers "" so the question takes its default: before, the
// promise never settled and Node exited with "Detected unsettled top-level await" (release-check).
import { createInterface } from "node:readline";

/** `question` on `output`, then the line typed on `input`, or "" when input ends first. */
export function askLine(question, { input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, output });
  return new Promise((resolve) => {
    let answered = false;
    rl.on("close", () => {
      if (answered) return;
      answered = true;
      // The person's line ended without a newline: the next output starts on a line of its own.
      output.write("\n");
      resolve("");
    });
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      resolve(answer);
    });
  });
}
