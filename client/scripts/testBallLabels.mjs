import assert from "node:assert/strict";
import { getBallAriaLabel, getBallAnnouncement } from "../src/services/ballLabels.ts";

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`PASS | ${name}`);
};

check("Dot ball (0 runs)", () => {
  assert.equal(getBallAriaLabel({ runs: 0, extras: 0, extraType: "none" }), "Dot ball, no run");
});

check("Single run (singular)", () => {
  assert.equal(getBallAriaLabel({ runs: 1, extras: 0, extraType: "none" }), "1 run scored");
});

check("Multiple runs (2 and 3)", () => {
  assert.equal(getBallAriaLabel({ runs: 2, extras: 0, extraType: "none" }), "2 runs scored");
  assert.equal(getBallAriaLabel({ runs: 3, extras: 0, extraType: "none" }), "3 runs scored");
});

check("Four and Six boundaries", () => {
  assert.equal(getBallAriaLabel({ runs: 4, extras: 0, extraType: "none" }), "Four runs");
  assert.equal(getBallAriaLabel({ runs: 6, extras: 0, extraType: "none" }), "Six runs");
});

check("Wide deliveries (1 extra and multiple extras)", () => {
  assert.equal(getBallAriaLabel({ runs: 0, extras: 1, extraType: "wide" }), "Wide delivery, 1 extra run");
  assert.equal(getBallAriaLabel({ runs: 0, extras: 2, extraType: "wide" }), "Wide delivery, 2 extra runs");
  assert.equal(getBallAriaLabel({ runs: 0, extras: 0, extraType: "wide" }), "Wide delivery");
});

check("No-ball deliveries (extra only and with bat runs)", () => {
  assert.equal(getBallAriaLabel({ runs: 0, extras: 1, extraType: "no_ball" }), "No ball, 1 extra run");
  assert.equal(
    getBallAriaLabel({ runs: 4, extras: 1, extraType: "no_ball" }),
    "No ball, 4 runs off bat, 1 extra run"
  );
  assert.equal(
    getBallAriaLabel({ runs: 1, extras: 1, extraType: "no_ball" }),
    "No ball, 1 run off bat, 1 extra run"
  );
});

check("Byes, leg byes, and penalty runs", () => {
  assert.equal(getBallAriaLabel({ runs: 0, extras: 1, extraType: "bye" }), "1 bye");
  assert.equal(getBallAriaLabel({ runs: 0, extras: 2, extraType: "leg_bye" }), "2 leg byes");
  assert.equal(getBallAriaLabel({ runs: 0, extras: 5, extraType: "penalty" }), "5 penalty runs");
});

check("Wickets (basic, kind + playerOut, and wicket on wide)", () => {
  assert.equal(getBallAriaLabel({ wicket: { isWicket: true, kind: "none" } }), "Wicket");
  assert.equal(
    getBallAriaLabel({
      runs: 0,
      extras: 0,
      extraType: "none",
      wicket: { isWicket: true, kind: "caught", playerOut: "R. Sharma" },
    }),
    "Wicket, caught, R. Sharma out"
  );
  assert.equal(
    getBallAriaLabel({
      runs: 0,
      extras: 1,
      extraType: "wide",
      wicket: { isWicket: true, kind: "stumped", playerOut: "Batter 3" },
    }),
    "Wicket, stumped, Batter 3 out, wide delivery, 1 extra run"
  );
});

check("Missing or unexpected ball data does not throw", () => {
  assert.equal(getBallAriaLabel(null), "Delivery");
  assert.equal(getBallAriaLabel(undefined), "Delivery");
  assert.equal(getBallAriaLabel({}), "Dot ball, no run");
  assert.equal(getBallAriaLabel({ runs: -5, extras: Number.NaN }), "Dot ball, no run");
});

check("getBallAnnouncement formats compact screen-reader string", () => {
  const msg = getBallAnnouncement({
    over: 1,
    ball: 4,
    runs: 6,
    extras: 0,
    extraType: "none",
    commentary: "Launched over long-on!",
  });
  assert.equal(msg, "Over 1.4: Six runs. Launched over long-on!");
  assert.equal(getBallAnnouncement(null), "");
});

console.log(`BALL LABEL A11Y SUMMARY: ${passed}/${passed} PASSED`);
