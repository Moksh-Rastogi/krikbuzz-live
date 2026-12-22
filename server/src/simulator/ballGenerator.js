const SQUADS = {
  IND: [
    "R. Sharma",
    "S. Gill",
    "V. Kohli",
    "S. Yadav",
    "H. Pandya",
    "R. Pant",
    "R. Jadeja",
    "A. Patel",
    "K. Yadav",
    "J. Bumrah",
    "M. Siraj",
  ],
  AUS: [
    "T. Head",
    "M. Marsh",
    "S. Smith",
    "G. Maxwell",
    "M. Stoinis",
    "T. David",
    "J. Inglis",
    "P. Cummins",
    "M. Starc",
    "A. Zampa",
    "J. Hazlewood",
  ],
};

const WICKET_KINDS = ["bowled", "caught", "lbw", "run_out", "stumped", "hit_wicket"];
const FIELDER_REQUIRED_KINDS = new Set(["caught", "run_out", "stumped"]);

const OUTCOME_TABLE = [
  { type: "dot", weight: 28 },
  { type: "single", weight: 30 },
  { type: "double", weight: 10 },
  { type: "triple", weight: 2 },
  { type: "four", weight: 10 },
  { type: "six", weight: 5 },
  { type: "wide", weight: 6 },
  { type: "no_ball", weight: 3 },
  { type: "wicket", weight: 6 },
];

const TOTAL_WEIGHT = OUTCOME_TABLE.reduce((sum, item) => sum + item.weight, 0);

const pickRandom = (list, rng = Math.random) => {
  return list[Math.floor(rng() * list.length)];
};

const pickWeightedOutcome = (rng = Math.random) => {
  let cursor = rng() * TOTAL_WEIGHT;
  for (const entry of OUTCOME_TABLE) {
    cursor -= entry.weight;
    if (cursor < 0) {
      return entry.type;
    }
  }
  return "dot";
};

const getPlayerName = (teamCode, index) => {
  const squad = SQUADS[teamCode];
  if (squad && squad.length > 0) {
    return squad[index % squad.length];
  }
  return `${teamCode} Batter ${index + 1}`;
};

const getFielderName = (teamCode, rng = Math.random) => {
  const squad = SQUADS[teamCode];
  if (squad && squad.length > 0) {
    return pickRandom(squad, rng);
  }
  return `${teamCode} Fielder`;
};

const generateDelivery = ({
  battingTeam,
  bowlingTeam,
  currentWickets = 0,
  rng = Math.random,
} = {}) => {
  const outcome = pickWeightedOutcome(rng);
  const defaultWicket = {
    isWicket: false,
    kind: "none",
    playerOut: null,
    fielder: null,
  };

  switch (outcome) {
    case "dot":
      return {
        runs: 0,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "Dot ball. Good tight line and length.",
      };
    case "single":
      return {
        runs: 1,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "Worked into the gap for a quick single.",
      };
    case "double":
      return {
        runs: 2,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "Pushed into the deep, easy two runs.",
      };
    case "triple":
      return {
        runs: 3,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "Great running between the wickets for three.",
      };
    case "four":
      return {
        runs: 4,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "FOUR! Timed crisply through the gap to the boundary.",
      };
    case "six":
      return {
        runs: 6,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "SIX! Launched high and well over the ropes.",
      };
    case "wide":
      return {
        runs: 0,
        extras: 1,
        extraType: "wide",
        isLegal: false,
        wicket: defaultWicket,
        commentary: "Wide ball! Drifting outside the guideline.",
      };
    case "no_ball": {
      const batRuns = pickRandom([0, 0, 1, 1, 2, 4, 6], rng);
      return {
        runs: batRuns,
        extras: 1,
        extraType: "no_ball",
        isLegal: false,
        wicket: defaultWicket,
        commentary:
          batRuns > 0
            ? `No ball! Overstepped and ${batRuns} run(s) off the bat.`
            : "No ball! Bowler overstepped the popping crease.",
      };
    }
    case "wicket": {
      const kind = pickRandom(WICKET_KINDS, rng);
      const playerOut = getPlayerName(battingTeam, currentWickets);
      const fielder = FIELDER_REQUIRED_KINDS.has(kind)
        ? getFielderName(bowlingTeam, rng)
        : null;
      const commentary = fielder
        ? `WICKET! ${playerOut} is ${kind.replace("_", " ")} (${fielder}).`
        : `WICKET! ${playerOut} is ${kind.replace("_", " ")}.`;
      return {
        runs: 0,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: {
          isWicket: true,
          kind,
          playerOut,
          fielder,
        },
        commentary,
      };
    }
    default:
      return {
        runs: 0,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: defaultWicket,
        commentary: "Dot ball.",
      };
  }
};

module.exports = {
  generateDelivery,
  OUTCOME_TABLE,
  WICKET_KINDS,
};
