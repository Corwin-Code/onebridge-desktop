import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  id?: string;
  name?: string;
  run?: string;
  if?: string;
  with?: Record<string, string>;
}
interface Job {
  if?: string;
  needs?: string[];
  steps: Step[];
}

const root = path.resolve(__dirname, "../..");
const read = (file: string) =>
  parse(readFileSync(path.join(root, ".github/workflows", file), "utf8")) as {
    jobs: Record<string, Job>;
  };
const ci = read("ci.yml");
const candidate = read("onebridge-candidate.yml");

const filtersOf = (job: Job, id: string) =>
  parse(job.steps.find((s) => s.id === id)!.with!.filters) as Record<
    string,
    string[]
  >;
const ciFilters = filtersOf(ci.jobs.changes, "filter");
const verify = candidate.jobs.verify;
const covered = verify.steps.find((s) => s.id === "covered")!;
const coveredFilters = filtersOf(verify, "covered");

// On a pull request the candidate workflow leaves a full suite to ci.yml. That
// is only sound while ci.yml runs the suite for every pull request the
// candidate workflow skips it for, and the result is part of the required gate.
describe("suites the candidate workflow leaves to ci.yml", () => {
  it.each([
    ["native", "backend"],
    ["frontend", "frontend"],
  ])("skips %s only for paths in ci.yml's %s filter", (suite, area) => {
    expect(coveredFilters[suite].length).toBeGreaterThan(0);
    for (const pattern of coveredFilters[suite]) {
      expect(ciFilters[area], pattern).toContain(pattern);
    }
  });

  it("ci.yml runs the suites for those paths and gates on them", () => {
    expect(ci.jobs.backend.if).toBe("needs.changes.outputs.backend == 'true'");
    for (const job of ["frontend", "frontend-tests"]) {
      expect(ci.jobs[job].if, job).toBe(
        "needs.changes.outputs.frontend == 'true'",
      );
    }
    expect(ci.jobs["ci-gate"].needs).toEqual(
      expect.arrayContaining(["backend", "frontend", "frontend-tests"]),
    );
    const runs = (job: string) =>
      ci.jobs[job].steps.map((s) => s.run ?? "").join("\n");
    expect(runs("backend")).toMatch(
      /^cargo nextest run --manifest-path src-tauri\/Cargo\.toml --profile ci$/m,
    );
    // The three vitest projects, split over two jobs.
    expect(runs("frontend")).toContain(
      "pnpm test:unit --project=node-unisolated --project=node-isolated",
    );
    expect(runs("frontend-tests")).toContain("pnpm test:unit --project=jsdom");
  });

  it("runs both suites itself whenever ci.yml may not", () => {
    // Pushes, nightly and manual runs skip the path check, so its outputs are
    // empty and neither suite is skipped.
    expect(covered.if).toBe("github.event_name == 'pull_request'");
    const suite = (command: string) =>
      verify.steps.find((s) => s.run?.includes(command))!;
    expect(suite("cargo test --locked --lib --tests").if).toBe(
      "steps.covered.outputs.native != 'true'",
    );
    expect(suite("pnpm test:unit").if).toBe(
      "steps.covered.outputs.frontend != 'true'",
    );
  });
});
