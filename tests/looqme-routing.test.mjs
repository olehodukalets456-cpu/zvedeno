import assert from "node:assert/strict";
import test from "node:test";
import {
  LOOQME_PROJECTS,
  classifyLooqmeCampaign,
  belongsToLooqmeDirection
} from "../packages/classification/src/looqme.ts";

test("routes four LOOQME directions with correct priority", () => {
  const examples = [
    ["DO | LOOQME-HUB | META | загальний запит", "looqme-hub"],
    ["DO | GETBUZZ | 27.11", "getbuzz"],
    ["DO | LOOQME | REPORTS | ЗВІТ", "reports"],
    ["DO | THINK | REELS", "think"],
    ["GET-BUZZ Registration", "getbuzz"],
    ["Сервіс звітів", "reports"]
  ];
  for (const [name, expected] of examples) {
    assert.equal(classifyLooqmeCampaign(name), expected, name);
    assert.equal(LOOQME_PROJECTS.filter((direction) =>
      belongsToLooqmeDirection(name, direction.key)).length, 1, name);
  }
});

test("unmapped campaigns are excluded from every direction, not invented", () => {
  assert.equal(classifyLooqmeCampaign("Generic unnamed Meta campaign"), null);
  assert.equal(LOOQME_PROJECTS.filter((direction) =>
    belongsToLooqmeDirection("Generic unnamed Meta campaign", direction.key)).length, 0);
});

test("priority prevents overlapping keyword attribution", () => {
  assert.equal(classifyLooqmeCampaign("THINK GETBUZZ REPORTS HUB"), "think");
  assert.equal(classifyLooqmeCampaign("GETBUZZ REPORTS LOOQME"), "getbuzz");
  assert.equal(classifyLooqmeCampaign("REPORTS LOOQME"), "reports");
});

test("each direction has a unique project slug", () => {
  assert.equal(LOOQME_PROJECTS.length, 4);
  assert.equal(new Set(LOOQME_PROJECTS.map((direction) => direction.slug)).size, 4);
});
