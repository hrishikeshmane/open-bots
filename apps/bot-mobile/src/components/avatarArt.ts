/**
 * OpenBots' characters, copied from packages/bot-ui/src/avatar (SYNC.md: copy; regenerate with
 * `node apps/bot-mobile/scripts/sync-avatar-art.mjs` after a change there). Every character of
 * both families at rest and in each state's pose: a body path in the Bot's colour and two eyes
 * (white, or ink with white glints), and each pixel character's form, drawn over the body.
 * The app draws from ../avatar/tracks.ts; this file is what the tests hold that drawing to.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

export interface Still {
  /** The side of the square grid the art is drawn on: the viewBox. */
  readonly box: number;
  readonly family: "pixel" | "flat";
  readonly body: { readonly d: string; readonly round: number | null; readonly transform: string | null };
  readonly eyes: { readonly transform: string | null; readonly color: string; readonly rects: ReadonlyArray<Rect>; readonly glints: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

/** One layer of a body's form, drawn over the body in its transform: black or white at an alpha. */
export interface PaintLayer {
  readonly d: string;
  readonly fill: "#000" | "#fff";
  readonly opacity: number;
  /** The grain's flecks (bot-web leaves them out below 1.5 device pixels a cell; a phone's cells are bigger). */
  readonly grain: boolean;
}

export type Pose = "rest" | "idle" | "working" | "needs-you" | "done" | "asleep" | "failed";

export const STILLS: Readonly<Record<string, Readonly<Record<Pose, Still>>>> = {
  "bubble": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 7,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 9h1v1h-1zM7 8h1v1h-1zM8 8h1v1h-1zM9 9h1v1h-1zM14 9h1v1h-1zM15 8h1v1h-1zM16 8h1v1h-1zM17 9h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 10,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 2L17 2L17 3L20 3L20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L4 17L4 16L3 16L3 14L2 14L2 6L3 6L3 4L4 4L4 3L7 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 9,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 9,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "antenna": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 10,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 12h1v1h-1zM7 11h1v1h-1zM8 11h1v1h-1zM9 12h1v1h-1zM14 12h1v1h-1zM15 11h1v1h-1zM16 11h1v1h-1zM17 12h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 13,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 1L14 1L14 5L13 5L13 7L20 7L20 8L21 8L21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L10 21L10 23L6 23L6 21L4 21L4 20L3 20L3 16L1 16L1 12L3 12L3 8L4 8L4 7L11 7L11 5L10 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "kit": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 14h1v1h-1zM7 13h1v1h-1zM8 13h1v1h-1zM9 14h1v1h-1zM14 14h1v1h-1zM15 13h1v1h-1zM16 13h1v1h-1zM17 14h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L2 18L2 12L3 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "cub": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 13h1v1h-1zM7 12h1v1h-1zM8 12h1v1h-1zM9 13h1v1h-1zM14 13h1v1h-1zM15 12h1v1h-1zM16 12h1v1h-1zM17 13h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 3L7 3L7 4L8 4L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4L17 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 11L3 11L3 8L2 8L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "sprout": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 14h1v1h-1zM7 13h1v1h-1zM8 13h1v1h-1zM9 14h1v1h-1zM14 14h1v1h-1zM15 13h1v1h-1zM16 13h1v1h-1zM17 14h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M4 2L9 2L9 3L10 3L10 4L14 4L14 3L15 3L15 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 8L15 8L15 9L17 9L17 10L19 10L19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L3 18L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9L9 8L11 8L11 7L9 7L9 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "onigiri": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 14h1v1h-1zM8 13h1v1h-1zM9 13h1v1h-1zM10 14h1v1h-1zM13 14h1v1h-1zM14 13h1v1h-1zM15 13h1v1h-1zM16 14h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 5L16 5L16 7L17 7L17 9L18 9L18 10L19 10L19 12L20 12L20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 15L3 15L3 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "wisp": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 10h1v1h-1zM8 9h1v1h-1zM9 9h1v1h-1zM10 10h1v1h-1zM13 10h1v1h-1zM14 9h1v1h-1zM15 9h1v1h-1zM16 10h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 2L15 2L15 3L17 3L17 4L18 4L18 6L19 6L19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 16L3 16L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "saucer": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 7,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 13,
            "y": 7,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M8 9h1v1h-1zM9 8h1v1h-1zM10 8h1v1h-1zM11 9h1v1h-1zM12 9h1v1h-1zM13 8h1v1h-1zM14 8h1v1h-1zM15 9h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 10,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 4L15 4L15 5L16 5L16 6L17 6L17 7L18 7L18 11L20 11L20 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "acorn": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 15h1v1h-1zM8 14h1v1h-1zM9 14h1v1h-1zM10 15h1v1h-1zM13 15h1v1h-1zM14 14h1v1h-1zM15 14h1v1h-1zM16 15h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 16,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 16,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 4L17 4L17 5L20 5L20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L4 17L4 13L5 13L5 12L4 12L4 11L3 11L3 10L2 10L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 15,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 15,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "mushroom": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 6,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 6,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 8h1v1h-1zM8 7h1v1h-1zM9 7h1v1h-1zM10 8h1v1h-1zM13 8h1v1h-1zM14 7h1v1h-1zM15 7h1v1h-1zM16 8h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 9,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 6L21 6L21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 13L1 13L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 8,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 8,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "tofu": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 15,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 11h1v1h-1zM7 10h1v1h-1zM8 10h1v1h-1zM9 11h1v1h-1zM14 11h1v1h-1zM15 10h1v1h-1zM16 10h1v1h-1zM17 11h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 15,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M3 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 6L3 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 15,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "bunny": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 15h1v1h-1zM8 14h1v1h-1zM9 14h1v1h-1zM10 15h1v1h-1zM13 15h1v1h-1zM14 14h1v1h-1zM15 14h1v1h-1zM16 15h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 16,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 16,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M6 1L9 1L9 2L10 2L10 9L14 9L14 7L15 7L15 4L16 4L16 3L18 3L18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 11L19 11L19 12L20 12L20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L2 17L2 15L3 15L3 13L4 13L4 12L5 12L5 11L6 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 15,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 15,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "fish": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 5,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 5,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 5,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 5,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 5,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 5,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 5,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 10,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 5,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 10,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M4 11h1v1h-1zM5 10h1v1h-1zM6 10h1v1h-1zM7 11h1v1h-1zM9 11h1v1h-1zM10 10h1v1h-1zM11 10h1v1h-1zM12 11h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 4,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 10,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 3L12 3L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 7L22 7L22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L1 13L1 11L2 11L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 5,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 10,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "octo": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 10h1v1h-1zM8 9h1v1h-1zM9 9h1v1h-1zM10 10h1v1h-1zM13 10h1v1h-1zM14 9h1v1h-1zM15 9h1v1h-1zM16 10h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 19L18 19L18 17L16 17L16 22L15 22L15 23L13 23L13 18L11 18L11 23L9 23L9 22L8 22L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 18L3 18L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "crab": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 13h1v1h-1zM8 12h1v1h-1zM9 12h1v1h-1zM10 13h1v1h-1zM13 13h1v1h-1zM14 12h1v1h-1zM15 12h1v1h-1zM16 13h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M2 3L5 3L5 4L4 4L4 6L5 6L5 5L7 5L7 7L6 7L6 11L18 11L18 7L17 7L17 5L19 5L19 6L20 6L20 4L19 4L19 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 16L3 16L3 15L4 15L4 13L5 13L5 11L4 11L4 9L3 9L3 8L1 8L1 4L2 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "bat": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 9,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 10,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 11h1v1h-1zM8 10h1v1h-1zM9 10h1v1h-1zM10 11h1v1h-1zM13 11h1v1h-1zM14 10h1v1h-1zM15 10h1v1h-1zM16 11h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M8 3L9 3L9 5L10 5L10 6L14 6L14 5L15 5L15 3L16 3L16 8L17 8L17 9L18 9L18 8L20 8L20 7L22 7L22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L3 14L3 13L2 13L2 14L1 14L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 11,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "cactus": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M8 10h1v1h-1zM9 9h1v1h-1zM10 9h1v1h-1zM11 10h1v1h-1zM12 10h1v1h-1zM13 9h1v1h-1zM14 9h1v1h-1zM15 10h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M9 3L15 3L15 4L16 4L16 14L18 14L18 10L19 10L19 9L20 9L20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 14L3 14L3 13L2 13L2 8L3 8L3 7L4 7L4 6L5 6L5 7L6 7L6 11L8 11L8 4L9 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 13,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "cloud": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 14,
            "y": 12,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 8,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 13,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M7 14h1v1h-1zM8 13h1v1h-1zM9 13h1v1h-1zM10 14h1v1h-1zM13 14h1v1h-1zM14 13h1v1h-1zM15 13h1v1h-1zM16 14h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 14,
            "y": 15,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M10 5L18 5L18 6L19 6L19 7L20 7L20 9L21 9L21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L2 17L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 14,
            "y": 14,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "mug": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 12,
            "y": 11,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 7,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 12,
            "y": 12,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M6 13h1v1h-1zM7 12h1v1h-1zM8 12h1v1h-1zM9 13h1v1h-1zM11 13h1v1h-1zM12 12h1v1h-1zM13 12h1v1h-1zM14 13h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 6,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 12,
            "y": 14,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM4 6L17 6L17 7L18 7L18 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 7L4 7ZM18 12L18 16L21 16L21 12Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 7,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 12,
            "y": 13,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "rocket": {
    "rest": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 2,
            "h": 3,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          },
          {
            "x": 13,
            "y": 8,
            "w": 2,
            "h": 4,
            "r": 0
          }
        ],
        "glints": [
          {
            "x": 9,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 9,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#1c1622",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M8 10h1v1h-1zM9 9h1v1h-1zM10 9h1v1h-1zM11 10h1v1h-1zM12 10h1v1h-1zM13 9h1v1h-1zM14 9h1v1h-1zM15 10h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 8,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          },
          {
            "x": 13,
            "y": 11,
            "w": 3,
            "h": 1,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 24,
      "family": "pixel",
      "body": {
        "d": "M11 1L13 1L13 2L15 2L15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L18 14L18 16L19 16L19 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19L16 18L17 18L17 17L16 17L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L8 18L8 17L7 17L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 16L6 16L6 14L7 14L7 13L6 13L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 1)",
        "color": "#1c1622",
        "rects": [
          {
            "x": 9,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          },
          {
            "x": 13,
            "y": 10,
            "w": 2,
            "h": 2,
            "r": 0
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "squircle": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 23,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 23,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 13,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 23,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 12.72,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 22.72,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M12.2 20.1Q15 14.7 17.8 20.1M22.2 20.1Q25 14.7 27.8 20.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 12.1,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 22.7,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 23,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "circle": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8) rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2) rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.72,
            "y": 12.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 21.72,
            "y": 12.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(10 20 18)",
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M13.2 19.1Q16 13.7 18.8 19.1M21.2 19.1Q24 13.7 26.8 19.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.1,
            "y": 18.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 21.7,
            "y": 18.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(10 20 18)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "arch": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 15,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 15,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 15,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 15,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 18.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 18.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.22,
            "y": 14.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 22.22,
            "y": 14.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M12.7 21.1Q15.5 15.7 18.3 21.1M21.7 21.1Q24.5 15.7 27.3 21.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 12.6,
            "y": 20.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 22.2,
            "y": 20.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 18.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 18.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "pill": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 13,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.72,
            "y": 12.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 21.72,
            "y": 12.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M13.2 19.1Q16 13.7 18.8 19.1M21.2 19.1Q24 13.7 26.8 19.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.1,
            "y": 18.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 21.7,
            "y": 18.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 16.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "flower": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.22,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 22.22,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M12.7 20.1Q15.5 14.7 18.3 20.1M21.7 20.1Q24.5 14.7 27.3 20.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 12.6,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 22.2,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.5,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22.5,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "drop": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8) rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2) rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.72,
            "y": 18.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 21.72,
            "y": 18.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(-12 20 24)",
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M13.2 25.1Q16 19.7 18.8 25.1M21.2 25.1Q24 19.7 26.8 25.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.1,
            "y": 24.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 21.7,
            "y": 24.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(-12 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "hexagon": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 14,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.72,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 21.72,
            "y": 13.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M13.2 20.1Q16 14.7 18.8 20.1M21.2 20.1Q24 14.7 26.8 20.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.1,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 21.7,
            "y": 19.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 4l14 8v16l-14 8-14-8V12z",
        "round": 5,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 17.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "triangle": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.4,
            "y": 22.4,
            "w": 5.2,
            "h": 5.2,
            "r": 2.6
          },
          {
            "x": 21.4,
            "y": 22.4,
            "w": 5.2,
            "h": 5.2,
            "r": 2.6
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [
          {
            "x": 13.4,
            "y": 22.4,
            "w": 5.2,
            "h": 5.2,
            "r": 2.6
          },
          {
            "x": 21.4,
            "y": 22.4,
            "w": 5.2,
            "h": 5.2,
            "r": 2.6
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.4,
            "y": 24.936,
            "w": 5.2,
            "h": 3.328,
            "r": 1.664
          },
          {
            "x": 21.4,
            "y": 24.936,
            "w": 5.2,
            "h": 3.328,
            "r": 1.664
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.036,
            "y": 21.736,
            "w": 5.928,
            "h": 5.928,
            "r": 2.6
          },
          {
            "x": 21.036,
            "y": 21.736,
            "w": 5.928,
            "h": 5.928,
            "r": 2.6
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M12.36 26.6Q16 21.2 19.64 26.6M20.36 26.6Q24 21.2 27.64 26.6",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 12.32,
            "y": 25.958,
            "w": 6.76,
            "h": 0.884,
            "r": 0.442
          },
          {
            "x": 20.92,
            "y": 25.958,
            "w": 6.76,
            "h": 0.884,
            "r": 0.442
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M20 6l15 28H5z",
        "round": 6,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.4,
            "y": 24.936,
            "w": 5.2,
            "h": 3.328,
            "r": 1.664
          },
          {
            "x": 21.4,
            "y": 24.936,
            "w": 5.2,
            "h": 3.328,
            "r": 1.664
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  },
  "blob": {
    "rest": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "idle": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          },
          {
            "x": 22,
            "y": 19,
            "w": 4,
            "h": 9,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "working": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": "translate(20 40) rotate(-2) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(-2 0.8) rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "needs-you": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(0 -1.2) rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.72,
            "y": 18.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          },
          {
            "x": 21.72,
            "y": 18.07,
            "w": 4.56,
            "h": 10.26,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "done": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "rotate(8 20 24)",
        "color": "#fff",
        "rects": [],
        "glints": [],
        "happy": {
          "d": "M13.2 25.1Q16 19.7 18.8 25.1M21.2 25.1Q24 19.7 26.8 25.1",
          "stroke": 2.2
        }
      }
    },
    "asleep": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": "translate(20 40) rotate(6) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 13.1,
            "y": 24.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          },
          {
            "x": 21.7,
            "y": 24.135,
            "w": 5.2,
            "h": 1.53,
            "r": 0.765
          }
        ],
        "glints": [],
        "happy": null
      }
    },
    "failed": {
      "box": 40,
      "family": "flat",
      "body": {
        "d": "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z",
        "round": null,
        "transform": "translate(20 40) rotate(3) scale(1 1) translate(-20 -40)"
      },
      "eyes": {
        "transform": "translate(0 2) rotate(8 20 24)",
        "color": "#fff",
        "rects": [
          {
            "x": 14,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          },
          {
            "x": 22,
            "y": 22.22,
            "w": 4,
            "h": 5.76,
            "r": 2
          }
        ],
        "glints": [],
        "happy": null
      }
    }
  }
};

/** Each pixel character's form; a flat character has none. */
export const PAINT: Readonly<Record<string, ReadonlyArray<PaintLayer>>> = {
  "bubble": [
    {
      "d": "M19 3L20 3L20 4L19 4ZM20 4L21 4L21 6L22 6L22 14L21 14L21 16L20 16L20 17L17 17L17 18L8 18L8 19L7 19L7 20L6 20L6 21L5 21L5 22L4 22L4 19L5 19L5 17L6 17L6 16L15 16L15 15L18 15L18 14L19 14L19 12L20 12ZM2 12L3 12L3 14L2 14ZM3 14L4 14L4 15L5 15L5 17L4 17L4 16L3 16Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M7 2L17 2L17 3L19 3L19 4L20 4L20 5L17 5L17 4L9 4L9 5L6 5L6 6L5 6L5 8L4 8L4 14L3 14L3 12L2 12L2 6L3 6L3 4L4 4L4 3L7 3Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M8.5 2.5h0.5v.5h-0.5zM4 3h0.5v.5h-0.5zM10 3h0.5v.5h-0.5zM18.5 3h1v.5h-1zM5 3.5h0.5v.5h-0.5zM7.5 3.5h0.5v.5h-0.5zM8.5 3.5h0.5v.5h-0.5zM7.5 4.5h0.5v.5h-0.5zM9 4.5h0.5v.5h-0.5zM10 4.5h1v.5h-1zM15.5 4.5h1v.5h-1zM18.5 4.5h0.5v.5h-0.5zM17 5h0.5v.5h-0.5zM14 6h0.5v.5h-0.5zM19.5 6h0.5v.5h-0.5zM3.5 6.5h0.5v.5h-0.5zM4.5 6.5h0.5v.5h-0.5zM18.5 6.5h0.5v.5h-0.5zM6.5 7h0.5v.5h-0.5zM11 7h0.5v.5h-0.5zM12 7h0.5v.5h-0.5zM6 7.5h0.5v.5h-0.5zM8.5 7.5h0.5v.5h-0.5zM12.5 7.5h0.5v.5h-0.5zM20 7.5h0.5v.5h-0.5zM2 8h0.5v.5h-0.5zM10 8h0.5v.5h-0.5zM14 8h0.5v.5h-0.5zM5 8.5h0.5v.5h-0.5zM7 8.5h0.5v.5h-0.5zM8.5 8.5h0.5v.5h-0.5zM10.5 8.5h0.5v.5h-0.5zM11.5 8.5h0.5v.5h-0.5zM14 8.5h0.5v.5h-0.5zM15 8.5h0.5v.5h-0.5zM21.5 8.5h0.5v.5h-0.5zM5 9h0.5v.5h-0.5zM6 9h0.5v.5h-0.5zM7 9h0.5v.5h-0.5zM10.5 9h0.5v.5h-0.5zM17.5 9h0.5v.5h-0.5zM10 9.5h0.5v.5h-0.5zM11 9.5h0.5v.5h-0.5zM12.5 9.5h0.5v.5h-0.5zM16 9.5h0.5v.5h-0.5zM21.5 9.5h0.5v.5h-0.5zM2.5 10h0.5v.5h-0.5zM6 10h0.5v.5h-0.5zM10 10h0.5v.5h-0.5zM11.5 10h0.5v.5h-0.5zM18 10h2v.5h-2zM4.5 10.5h0.5v.5h-0.5zM12.5 10.5h0.5v.5h-0.5zM8 11h0.5v.5h-0.5zM10 11h0.5v.5h-0.5zM12.5 11h0.5v.5h-0.5zM18 11h0.5v.5h-0.5zM17 11.5h1.5v.5h-1.5zM4.5 12h0.5v.5h-0.5zM10.5 12h0.5v.5h-0.5zM17 12h0.5v.5h-0.5zM7.5 12.5h0.5v.5h-0.5zM5 13h0.5v.5h-0.5zM6 13h0.5v.5h-0.5zM10 13h0.5v.5h-0.5zM14 13h0.5v.5h-0.5zM19.5 13h0.5v.5h-0.5zM2 13.5h1.5v.5h-1.5zM10.5 13.5h0.5v.5h-0.5zM12 13.5h0.5v.5h-0.5zM13 13.5h0.5v.5h-0.5zM14 13.5h0.5v.5h-0.5zM18 13.5h0.5v.5h-0.5zM21.5 13.5h0.5v.5h-0.5zM10.5 14h0.5v.5h-0.5zM17 14h0.5v.5h-0.5zM7 14.5h0.5v.5h-0.5zM10 14.5h0.5v.5h-0.5zM4.5 15h0.5v.5h-0.5zM6 15h0.5v.5h-0.5zM10.5 15h1v.5h-1zM12.5 15h0.5v.5h-0.5zM13.5 15h0.5v.5h-0.5zM15 15h0.5v.5h-0.5zM20 15h0.5v.5h-0.5zM10.5 15.5h0.5v.5h-0.5zM12 16h0.5v.5h-0.5zM13 16h1v.5h-1zM10 16.5h0.5v.5h-0.5zM19 16.5h0.5v.5h-0.5zM7.5 17h0.5v.5h-0.5zM8.5 17h0.5v.5h-0.5zM16 17h0.5v.5h-0.5zM14.5 17.5h1v.5h-1zM4 19h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M14.5 2h0.5v.5h-0.5zM6.5 3.5h0.5v.5h-0.5zM7 4h0.5v.5h-0.5zM8 4h0.5v.5h-0.5zM13 4h0.5v.5h-0.5zM17 4h0.5v.5h-0.5zM6 5h0.5v.5h-0.5zM11 5h0.5v.5h-0.5zM6 6h0.5v.5h-0.5zM10 6h0.5v.5h-0.5zM12.5 6h0.5v.5h-0.5zM12.5 6.5h0.5v.5h-0.5zM15 6.5h0.5v.5h-0.5zM3.5 7h0.5v.5h-0.5zM8.5 7h0.5v.5h-0.5zM13 7h0.5v.5h-0.5zM21 7h0.5v.5h-0.5zM5 7.5h0.5v.5h-0.5zM14.5 7.5h1v.5h-1zM16.5 7.5h0.5v.5h-0.5zM3.5 8h0.5v.5h-0.5zM4.5 8h0.5v.5h-0.5zM7.5 8h0.5v.5h-0.5zM12.5 8h0.5v.5h-0.5zM2 9.5h0.5v.5h-0.5zM3 9.5h0.5v.5h-0.5zM9 10h0.5v.5h-0.5zM16.5 10h0.5v.5h-0.5zM17.5 10h0.5v.5h-0.5zM5 10.5h0.5v.5h-0.5zM3.5 11h0.5v.5h-0.5zM6.5 11h0.5v.5h-0.5zM15.5 11.5h0.5v.5h-0.5zM18.5 12h0.5v.5h-0.5zM20 12h0.5v.5h-0.5zM16 12.5h0.5v.5h-0.5zM17 12.5h0.5v.5h-0.5zM21 12.5h0.5v.5h-0.5zM3 13h0.5v.5h-0.5zM15 13.5h0.5v.5h-0.5zM3 14h0.5v.5h-0.5zM5 14h1v.5h-1zM20 14h0.5v.5h-0.5zM3.5 14.5h0.5v.5h-0.5zM6.5 14.5h0.5v.5h-0.5zM13.5 14.5h0.5v.5h-0.5zM20.5 14.5h0.5v.5h-0.5zM13 15h0.5v.5h-0.5zM18 15h1v.5h-1zM20.5 15h0.5v.5h-0.5zM5.5 15.5h0.5v.5h-0.5zM7.5 15.5h0.5v.5h-0.5zM17 15.5h0.5v.5h-0.5zM18.5 15.5h0.5v.5h-0.5zM9 16h0.5v.5h-0.5zM15.5 16h0.5v.5h-0.5zM16.5 16h0.5v.5h-0.5zM6.5 16.5h1v.5h-1zM8.5 16.5h1v.5h-1zM11.5 17h0.5v.5h-0.5zM9 17.5h0.5v.5h-0.5zM13.5 17.5h0.5v.5h-0.5zM5.5 18h0.5v.5h-0.5zM4 19.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "antenna": [
    {
      "d": "M12 1L14 1L14 5L10 5L10 3L12 3ZM19 7L20 7L20 8L21 8L21 10L19 10ZM21 12L23 12L23 16L21 16L21 20L20 20L20 21L18 21L18 23L14 23L14 21L16 21L16 19L18 19L18 18L19 18L19 14L21 14ZM1 14L3 14L3 16L1 16ZM3 18L4 18L4 19L6 19L6 21L4 21L4 20L3 20ZM8 19L14 19L14 21L10 21L10 23L6 23L6 21L8 21Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M10 1L12 1L12 3L10 3ZM11 5L12 5L12 7L19 7L19 9L6 9L6 10L5 10L5 14L1 14L1 12L3 12L3 8L4 8L4 7L11 7Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M12.5 2h0.5v.5h-0.5zM13.5 2h0.5v.5h-0.5zM13.5 2.5h0.5v.5h-0.5zM13.5 3h0.5v.5h-0.5zM11 5h0.5v.5h-0.5zM5.5 7h0.5v.5h-0.5zM13 7h1.5v.5h-1.5zM4 8h0.5v.5h-0.5zM5.5 8h0.5v.5h-0.5zM15.5 8h0.5v.5h-0.5zM6 8.5h0.5v.5h-0.5zM9.5 8.5h0.5v.5h-0.5zM13 8.5h0.5v.5h-0.5zM19 8.5h0.5v.5h-0.5zM20.5 8.5h0.5v.5h-0.5zM8 9h0.5v.5h-0.5zM10.5 9h0.5v.5h-0.5zM3 9.5h0.5v.5h-0.5zM16 9.5h0.5v.5h-0.5zM17 9.5h0.5v.5h-0.5zM3 10h0.5v.5h-0.5zM18 10h1v.5h-1zM7.5 10.5h0.5v.5h-0.5zM14 10.5h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM13 11h0.5v.5h-0.5zM17.5 11h0.5v.5h-0.5zM20 11h0.5v.5h-0.5zM3.5 11.5h0.5v.5h-0.5zM5 11.5h0.5v.5h-0.5zM20.5 11.5h0.5v.5h-0.5zM4 12h0.5v.5h-0.5zM5.5 12h0.5v.5h-0.5zM15 12h0.5v.5h-0.5zM1 12.5h0.5v.5h-0.5zM19.5 12.5h0.5v.5h-0.5zM20 13h0.5v.5h-0.5zM21 13h0.5v.5h-0.5zM5 13.5h0.5v.5h-0.5zM8 13.5h0.5v.5h-0.5zM14.5 13.5h0.5v.5h-0.5zM20 13.5h0.5v.5h-0.5zM10 14h0.5v.5h-0.5zM21.5 14h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM12.5 14.5h0.5v.5h-0.5zM15 14.5h0.5v.5h-0.5zM20 14.5h0.5v.5h-0.5zM1.5 15h0.5v.5h-0.5zM3.5 15h0.5v.5h-0.5zM12 15h0.5v.5h-0.5zM15 15h0.5v.5h-0.5zM2.5 15.5h0.5v.5h-0.5zM13.5 15.5h0.5v.5h-0.5zM15 15.5h0.5v.5h-0.5zM16.5 15.5h1v.5h-1zM8.5 16h0.5v.5h-0.5zM11.5 16h1v.5h-1zM3.5 16.5h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM17.5 16.5h0.5v.5h-0.5zM19 16.5h0.5v.5h-0.5zM5 17h0.5v.5h-0.5zM5 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM17 17.5h0.5v.5h-0.5zM10 18h0.5v.5h-0.5zM14.5 18h0.5v.5h-0.5zM15.5 18h0.5v.5h-0.5zM17 18h0.5v.5h-0.5zM3 18.5h0.5v.5h-0.5zM19.5 18.5h0.5v.5h-0.5zM16.5 19h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5zM18.5 19.5h0.5v.5h-0.5zM12 20.5h0.5v.5h-0.5zM16 22.5h0.5v.5h-0.5zM17.5 22.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M12 1h0.5v.5h-0.5zM12 1.5h0.5v.5h-0.5zM10.5 2h0.5v.5h-0.5zM10 2.5h0.5v.5h-0.5zM10 4.5h0.5v.5h-0.5zM11.5 4.5h0.5v.5h-0.5zM11 6.5h0.5v.5h-0.5zM18.5 7h0.5v.5h-0.5zM8.5 7.5h0.5v.5h-0.5zM16 7.5h0.5v.5h-0.5zM13 8h0.5v.5h-0.5zM7.5 8.5h0.5v.5h-0.5zM11 8.5h0.5v.5h-0.5zM6 9h0.5v.5h-0.5zM12.5 9h0.5v.5h-0.5zM4 9.5h0.5v.5h-0.5zM5 10h1v.5h-1zM9.5 10h0.5v.5h-0.5zM10.5 10h0.5v.5h-0.5zM13.5 10h0.5v.5h-0.5zM9 10.5h0.5v.5h-0.5zM12 10.5h0.5v.5h-0.5zM15.5 10.5h0.5v.5h-0.5zM3 11h1v.5h-1zM7.5 11h0.5v.5h-0.5zM20.5 11h0.5v.5h-0.5zM4 11.5h0.5v.5h-0.5zM6.5 11.5h0.5v.5h-0.5zM15 11.5h0.5v.5h-0.5zM20 11.5h0.5v.5h-0.5zM3.5 12h0.5v.5h-0.5zM9 12h0.5v.5h-0.5zM1.5 12.5h0.5v.5h-0.5zM6 12.5h0.5v.5h-0.5zM7 12.5h0.5v.5h-0.5zM10 12.5h1v.5h-1zM12.5 12.5h0.5v.5h-0.5zM3.5 13h0.5v.5h-0.5zM18.5 13h0.5v.5h-0.5zM22.5 13h0.5v.5h-0.5zM8.5 13.5h0.5v.5h-0.5zM11 13.5h0.5v.5h-0.5zM22 13.5h0.5v.5h-0.5zM5.5 14h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM8 14h0.5v.5h-0.5zM21 14h0.5v.5h-0.5zM4.5 14.5h0.5v.5h-0.5zM10 14.5h1v.5h-1zM20.5 14.5h0.5v.5h-0.5zM17 15h0.5v.5h-0.5zM19.5 15h0.5v.5h-0.5zM19 15.5h0.5v.5h-0.5zM20 15.5h0.5v.5h-0.5zM3.5 16h0.5v.5h-0.5zM5.5 16h1.5v.5h-1.5zM13 16h0.5v.5h-0.5zM16 16h0.5v.5h-0.5zM17.5 16h0.5v.5h-0.5zM19.5 16h0.5v.5h-0.5zM13.5 16.5h0.5v.5h-0.5zM15.5 16.5h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM12 17h0.5v.5h-0.5zM14 17h0.5v.5h-0.5zM15.5 17h0.5v.5h-0.5zM9 17.5h0.5v.5h-0.5zM14 17.5h0.5v.5h-0.5zM16.5 17.5h0.5v.5h-0.5zM7 18h0.5v.5h-0.5zM5 18.5h0.5v.5h-0.5zM8 18.5h0.5v.5h-0.5zM11.5 18.5h0.5v.5h-0.5zM16.5 18.5h0.5v.5h-0.5zM18.5 18.5h0.5v.5h-0.5zM9 19h0.5v.5h-0.5zM17 19h0.5v.5h-0.5zM4 19.5h0.5v.5h-0.5zM6.5 19.5h1v.5h-1zM14.5 19.5h0.5v.5h-0.5zM4 20h0.5v.5h-0.5zM8.5 20h0.5v.5h-0.5zM19 20h0.5v.5h-0.5zM4 20.5h0.5v.5h-0.5zM6 20.5h1v.5h-1zM14.5 20.5h0.5v.5h-0.5zM17.5 20.5h0.5v.5h-0.5zM7 21h0.5v.5h-0.5zM9 21h0.5v.5h-0.5zM16.5 21h0.5v.5h-0.5zM6 21.5h1v.5h-1zM17 21.5h0.5v.5h-0.5zM6.5 22h0.5v.5h-0.5zM15 22h0.5v.5h-0.5zM16 22h0.5v.5h-0.5zM17.5 22h0.5v.5h-0.5zM14.5 22.5h0.5v.5h-0.5zM15.5 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "kit": [
    {
      "d": "M19 3L21 3L21 12L22 12L22 18L21 18L21 20L20 20L20 21L18 21L18 22L6 22L6 21L4 21L4 20L3 20L3 18L4 18L4 19L6 19L6 20L16 20L16 19L18 19L18 18L19 18L19 16L20 16L20 10L19 10ZM2 16L3 16L3 18L2 18Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M3 3L5 3L5 4L6 4L6 5L7 5L7 6L8 6L8 7L9 7L9 8L10 8L10 9L14 9L14 8L15 8L15 7L16 7L16 6L17 6L17 5L18 5L18 4L19 4L19 8L18 8L18 9L17 9L17 10L16 10L16 11L10 11L10 10L9 10L9 9L8 9L8 8L7 8L7 7L6 7L6 6L5 6L5 14L2 14L2 12L3 12Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M3 3h0.5v.5h-0.5zM20 3.5h0.5v.5h-0.5zM18.5 4.5h0.5v.5h-0.5zM6 5h0.5v.5h-0.5zM17 5h0.5v.5h-0.5zM17 5.5h0.5v.5h-0.5zM4.5 6.5h0.5v.5h-0.5zM5.5 6.5h0.5v.5h-0.5zM18.5 6.5h1v.5h-1zM8.5 7.5h0.5v.5h-0.5zM16 8.5h0.5v.5h-0.5zM3.5 9h0.5v.5h-0.5zM5 9h0.5v.5h-0.5zM6 9h0.5v.5h-0.5zM13.5 9h0.5v.5h-0.5zM18.5 9h0.5v.5h-0.5zM5.5 9.5h0.5v.5h-0.5zM13 9.5h0.5v.5h-0.5zM15.5 10h0.5v.5h-0.5zM6.5 10.5h0.5v.5h-0.5zM8 11h0.5v.5h-0.5zM11 11h0.5v.5h-0.5zM13 11h0.5v.5h-0.5zM17 11h0.5v.5h-0.5zM5 11.5h0.5v.5h-0.5zM7.5 11.5h0.5v.5h-0.5zM12.5 11.5h0.5v.5h-0.5zM14.5 11.5h0.5v.5h-0.5zM20.5 11.5h0.5v.5h-0.5zM14.5 12h0.5v.5h-0.5zM2.5 12.5h0.5v.5h-0.5zM4 12.5h0.5v.5h-0.5zM9.5 12.5h0.5v.5h-0.5zM10.5 12.5h0.5v.5h-0.5zM3.5 13h0.5v.5h-0.5zM12.5 13h0.5v.5h-0.5zM16.5 13h1v.5h-1zM18.5 13h0.5v.5h-0.5zM2.5 13.5h1v.5h-1zM8.5 13.5h0.5v.5h-0.5zM18 13.5h0.5v.5h-0.5zM6 14h0.5v.5h-0.5zM16 14h1.5v.5h-1.5zM2 14.5h0.5v.5h-0.5zM3 14.5h0.5v.5h-0.5zM4.5 14.5h0.5v.5h-0.5zM8 14.5h0.5v.5h-0.5zM14 14.5h0.5v.5h-0.5zM15 14.5h1v.5h-1zM2 15h0.5v.5h-0.5zM10.5 15h0.5v.5h-0.5zM15.5 15h0.5v.5h-0.5zM4.5 15.5h0.5v.5h-0.5zM11.5 15.5h0.5v.5h-0.5zM13.5 15.5h0.5v.5h-0.5zM18 15.5h0.5v.5h-0.5zM21.5 15.5h0.5v.5h-0.5zM6.5 16h0.5v.5h-0.5zM9 16h0.5v.5h-0.5zM12 16h0.5v.5h-0.5zM17 16h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM12.5 16.5h0.5v.5h-0.5zM10 17.5h0.5v.5h-0.5zM16.5 17.5h0.5v.5h-0.5zM17.5 17.5h0.5v.5h-0.5zM3.5 18h0.5v.5h-0.5zM6 18h0.5v.5h-0.5zM15 18h0.5v.5h-0.5zM8 18.5h0.5v.5h-0.5zM19 18.5h0.5v.5h-0.5zM20.5 18.5h0.5v.5h-0.5zM7.5 19h0.5v.5h-0.5zM18.5 19h0.5v.5h-0.5zM7 19.5h0.5v.5h-0.5zM19.5 19.5h0.5v.5h-0.5zM13 20h0.5v.5h-0.5zM15.5 20h0.5v.5h-0.5zM7.5 20.5h0.5v.5h-0.5zM13.5 20.5h0.5v.5h-0.5zM18 20.5h1v.5h-1zM10.5 21h0.5v.5h-0.5zM16 21h0.5v.5h-0.5zM17 21h0.5v.5h-0.5zM6 21.5h0.5v.5h-0.5zM12 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M20.5 3.5h0.5v.5h-0.5zM18.5 4h0.5v.5h-0.5zM3.5 4.5h0.5v.5h-0.5zM4.5 4.5h0.5v.5h-0.5zM5.5 4.5h0.5v.5h-0.5zM18 4.5h0.5v.5h-0.5zM20 4.5h0.5v.5h-0.5zM3 5.5h0.5v.5h-0.5zM3 6h1v.5h-1zM17.5 6h0.5v.5h-0.5zM3.5 6.5h0.5v.5h-0.5zM15.5 7h0.5v.5h-0.5zM3.5 7.5h0.5v.5h-0.5zM6 7.5h0.5v.5h-0.5zM19 7.5h0.5v.5h-0.5zM3.5 8.5h0.5v.5h-0.5zM8.5 8.5h0.5v.5h-0.5zM18.5 8.5h0.5v.5h-0.5zM12.5 9h0.5v.5h-0.5zM6 9.5h0.5v.5h-0.5zM10 9.5h0.5v.5h-0.5zM7 10h0.5v.5h-0.5zM14 10h0.5v.5h-0.5zM17 10h0.5v.5h-0.5zM3 10.5h0.5v.5h-0.5zM9 10.5h0.5v.5h-0.5zM12.5 10.5h0.5v.5h-0.5zM18.5 10.5h0.5v.5h-0.5zM20.5 10.5h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM8 11.5h1v.5h-1zM14 11.5h0.5v.5h-0.5zM3.5 12h0.5v.5h-0.5zM9.5 12h0.5v.5h-0.5zM18.5 12h0.5v.5h-0.5zM20 12h0.5v.5h-0.5zM21.5 12h0.5v.5h-0.5zM9 12.5h0.5v.5h-0.5zM12.5 12.5h0.5v.5h-0.5zM16.5 12.5h0.5v.5h-0.5zM19.5 12.5h0.5v.5h-0.5zM8 13h0.5v.5h-0.5zM19 13h0.5v.5h-0.5zM7 13.5h0.5v.5h-0.5zM10 13.5h0.5v.5h-0.5zM17.5 13.5h0.5v.5h-0.5zM12 14h0.5v.5h-0.5zM18 14h0.5v.5h-0.5zM20 14h0.5v.5h-0.5zM21.5 14h0.5v.5h-0.5zM6.5 14.5h0.5v.5h-0.5zM3 15h0.5v.5h-0.5zM13 15h0.5v.5h-0.5zM14 15h0.5v.5h-0.5zM18 15h0.5v.5h-0.5zM8.5 15.5h1v.5h-1zM10 15.5h0.5v.5h-0.5zM10.5 16h0.5v.5h-0.5zM16.5 16h0.5v.5h-0.5zM19.5 16h0.5v.5h-0.5zM2.5 16.5h0.5v.5h-0.5zM3.5 16.5h0.5v.5h-0.5zM5 16.5h0.5v.5h-0.5zM15.5 16.5h0.5v.5h-0.5zM16.5 16.5h0.5v.5h-0.5zM17.5 16.5h0.5v.5h-0.5zM9.5 17h0.5v.5h-0.5zM16 17h0.5v.5h-0.5zM5 17.5h0.5v.5h-0.5zM6 17.5h0.5v.5h-0.5zM19 17.5h0.5v.5h-0.5zM17 18h0.5v.5h-0.5zM11 18.5h0.5v.5h-0.5zM4 19h0.5v.5h-0.5zM8.5 19h0.5v.5h-0.5zM12.5 19h0.5v.5h-0.5zM13.5 19h0.5v.5h-0.5zM20 19h0.5v.5h-0.5zM18 19.5h0.5v.5h-0.5zM9.5 20h0.5v.5h-0.5zM11.5 20h1v.5h-1zM19 20h0.5v.5h-0.5zM5.5 20.5h0.5v.5h-0.5zM19 20.5h0.5v.5h-0.5zM13 21h0.5v.5h-0.5zM6.5 21.5h0.5v.5h-0.5zM12.5 21.5h1v.5h-1zM14.5 21.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "cub": [
    {
      "d": "M6 3L7 3L7 4L6 4ZM20 3L21 3L21 4L22 4L22 8L21 8L21 11L22 11L22 17L21 17L21 19L20 19L20 20L19 20L19 21L17 21L17 22L14 22L14 23L10 23L10 22L7 22L7 21L5 21L5 20L4 20L4 19L3 19L3 17L4 17L4 18L5 18L5 19L7 19L7 20L10 20L10 21L12 21L12 20L15 20L15 19L17 19L17 18L18 18L18 17L19 17L19 15L20 15L20 9L19 9L19 6L20 6ZM2 6L3 6L3 8L2 8ZM2 15L3 15L3 17L2 17Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M3 3L6 3L6 4L8 4L8 6L7 6L7 5L5 5L5 6L4 6L4 10L5 10L5 13L4 13L4 14L2 14L2 11L3 11L3 6L2 6L2 4L3 4ZM17 3L20 3L20 5L19 5L19 6L18 6L18 8L14 8L14 7L12 7L12 8L8 8L8 6L10 6L10 5L14 5L14 6L16 6L16 4L17 4Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M19 3.5h0.5v.5h-0.5zM2.5 4h0.5v.5h-0.5zM3.5 4h0.5v.5h-0.5zM17.5 4h0.5v.5h-0.5zM2 4.5h0.5v.5h-0.5zM4 5h0.5v.5h-0.5zM7 5h0.5v.5h-0.5zM3.5 5.5h0.5v.5h-0.5zM7 5.5h0.5v.5h-0.5zM16.5 5.5h0.5v.5h-0.5zM19 5.5h0.5v.5h-0.5zM7.5 6h0.5v.5h-0.5zM11.5 6h0.5v.5h-0.5zM12.5 6.5h0.5v.5h-0.5zM16.5 6.5h0.5v.5h-0.5zM7 7.5h0.5v.5h-0.5zM9.5 7.5h0.5v.5h-0.5zM17.5 7.5h0.5v.5h-0.5zM18.5 7.5h0.5v.5h-0.5zM21 7.5h0.5v.5h-0.5zM3.5 8h0.5v.5h-0.5zM4.5 8h0.5v.5h-0.5zM7 8h0.5v.5h-0.5zM12 8h0.5v.5h-0.5zM14 8h0.5v.5h-0.5zM19.5 8h0.5v.5h-0.5zM5.5 8.5h0.5v.5h-0.5zM14.5 8.5h1v.5h-1zM18 8.5h1.5v.5h-1.5zM3 9h0.5v.5h-0.5zM20 9.5h0.5v.5h-0.5zM5.5 10h0.5v.5h-0.5zM6.5 10h0.5v.5h-0.5zM3.5 10.5h0.5v.5h-0.5zM18 10.5h0.5v.5h-0.5zM9 11h0.5v.5h-0.5zM12 11h0.5v.5h-0.5zM14.5 11h0.5v.5h-0.5zM15.5 11h0.5v.5h-0.5zM18 11h0.5v.5h-0.5zM8 11.5h1v.5h-1zM17.5 11.5h0.5v.5h-0.5zM8 12h0.5v.5h-0.5zM6 12.5h1v.5h-1zM14 12.5h0.5v.5h-0.5zM13 13h0.5v.5h-0.5zM10 13.5h0.5v.5h-0.5zM11.5 13.5h0.5v.5h-0.5zM18 13.5h0.5v.5h-0.5zM21 13.5h0.5v.5h-0.5zM11 14h0.5v.5h-0.5zM16 14h0.5v.5h-0.5zM17 14h0.5v.5h-0.5zM19 14h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM10.5 14.5h0.5v.5h-0.5zM12.5 14.5h0.5v.5h-0.5zM9 15h0.5v.5h-0.5zM11 15h0.5v.5h-0.5zM14 15h1v.5h-1zM21.5 15h0.5v.5h-0.5zM4.5 15.5h0.5v.5h-0.5zM6.5 16h0.5v.5h-0.5zM12 16h0.5v.5h-0.5zM13.5 16h0.5v.5h-0.5zM16 16h0.5v.5h-0.5zM12 16.5h0.5v.5h-0.5zM14 16.5h0.5v.5h-0.5zM16.5 16.5h1v.5h-1zM18.5 16.5h0.5v.5h-0.5zM6 17h0.5v.5h-0.5zM8 17h0.5v.5h-0.5zM17.5 17h0.5v.5h-0.5zM11.5 17.5h0.5v.5h-0.5zM13.5 17.5h0.5v.5h-0.5zM7 18h0.5v.5h-0.5zM12 18h0.5v.5h-0.5zM3.5 18.5h0.5v.5h-0.5zM11 18.5h0.5v.5h-0.5zM12 18.5h0.5v.5h-0.5zM8.5 19h1v.5h-1zM14 19h0.5v.5h-0.5zM6.5 19.5h1v.5h-1zM13 19.5h0.5v.5h-0.5zM15.5 19.5h0.5v.5h-0.5zM5.5 20.5h0.5v.5h-0.5zM15 20.5h0.5v.5h-0.5zM17 20.5h0.5v.5h-0.5zM11 21h0.5v.5h-0.5zM14.5 21h0.5v.5h-0.5zM11.5 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M4 3.5h1v.5h-1zM20.5 3.5h0.5v.5h-0.5zM4 4h0.5v.5h-0.5zM16 4h1v.5h-1zM16 4.5h0.5v.5h-0.5zM20.5 4.5h0.5v.5h-0.5zM3.5 5h0.5v.5h-0.5zM6.5 5h0.5v.5h-0.5zM10.5 5h0.5v.5h-0.5zM5 5.5h1v.5h-1zM6 6h0.5v.5h-0.5zM10 6h0.5v.5h-0.5zM12 6h0.5v.5h-0.5zM13.5 6h0.5v.5h-0.5zM15 6h0.5v.5h-0.5zM8 6.5h0.5v.5h-0.5zM13.5 6.5h0.5v.5h-0.5zM16 6.5h0.5v.5h-0.5zM5 7h0.5v.5h-0.5zM9.5 7h1v.5h-1zM12.5 7h0.5v.5h-0.5zM8 7.5h0.5v.5h-0.5zM12 7.5h1v.5h-1zM15 7.5h0.5v.5h-0.5zM5 8h0.5v.5h-0.5zM9 8h0.5v.5h-0.5zM15.5 8h0.5v.5h-0.5zM17 8h0.5v.5h-0.5zM4 8.5h0.5v.5h-0.5zM6.5 8.5h0.5v.5h-0.5zM11 8.5h0.5v.5h-0.5zM17.5 8.5h0.5v.5h-0.5zM6 9h1v.5h-1zM8 9h0.5v.5h-0.5zM18 9h0.5v.5h-0.5zM17 9.5h0.5v.5h-0.5zM13 10h0.5v.5h-0.5zM19.5 10h0.5v.5h-0.5zM5 10.5h0.5v.5h-0.5zM8 10.5h0.5v.5h-0.5zM2 11h0.5v.5h-0.5zM19.5 11h0.5v.5h-0.5zM21.5 11h0.5v.5h-0.5zM11 11.5h0.5v.5h-0.5zM3.5 12h0.5v.5h-0.5zM10.5 12h0.5v.5h-0.5zM11.5 12h0.5v.5h-0.5zM15.5 12h0.5v.5h-0.5zM17.5 12h1v.5h-1zM20 12h1v.5h-1zM9 12.5h0.5v.5h-0.5zM11.5 12.5h0.5v.5h-0.5zM13 12.5h0.5v.5h-0.5zM15.5 12.5h0.5v.5h-0.5zM18 13h0.5v.5h-0.5zM12.5 13.5h1v.5h-1zM3.5 14h0.5v.5h-0.5zM5 14h0.5v.5h-0.5zM16.5 14h0.5v.5h-0.5zM18 14h0.5v.5h-0.5zM2 14.5h0.5v.5h-0.5zM4 14.5h0.5v.5h-0.5zM13 14.5h0.5v.5h-0.5zM20.5 14.5h0.5v.5h-0.5zM19.5 15h0.5v.5h-0.5zM20.5 15h0.5v.5h-0.5zM3 15.5h0.5v.5h-0.5zM4 16h0.5v.5h-0.5zM10.5 16h0.5v.5h-0.5zM4 16.5h0.5v.5h-0.5zM13.5 16.5h0.5v.5h-0.5zM9 17h0.5v.5h-0.5zM19.5 17h0.5v.5h-0.5zM5.5 17.5h0.5v.5h-0.5zM12 17.5h0.5v.5h-0.5zM14 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM4.5 18h0.5v.5h-0.5zM11 18h0.5v.5h-0.5zM14 18h0.5v.5h-0.5zM20 18h0.5v.5h-0.5zM5.5 18.5h0.5v.5h-0.5zM7.5 18.5h0.5v.5h-0.5zM14.5 18.5h0.5v.5h-0.5zM4 19h0.5v.5h-0.5zM7.5 19h0.5v.5h-0.5zM16.5 19h0.5v.5h-0.5zM7.5 19.5h0.5v.5h-0.5zM10 19.5h0.5v.5h-0.5zM13 20h0.5v.5h-0.5zM6 20.5h0.5v.5h-0.5zM7 20.5h0.5v.5h-0.5zM9 21h1v.5h-1zM11.5 22h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "sprout": [
    {
      "d": "M4 2L6 2L6 3L7 3L7 4L9 4L9 5L13 5L13 4L15 4L15 3L16 3L16 2L20 2L20 3L19 3L19 4L18 4L18 5L17 5L17 6L15 6L15 7L13 7L13 6L7 6L7 5L6 5L6 4L5 4L5 3L4 3ZM18 10L19 10L19 11L18 11ZM19 11L20 11L20 13L21 13L21 18L20 18L20 20L19 20L19 21L17 21L17 22L15 22L15 23L9 23L9 22L7 22L7 21L5 21L5 20L4 20L4 18L5 18L5 19L7 19L7 20L9 20L9 21L13 21L13 20L15 20L15 19L17 19L17 18L18 18L18 16L19 16ZM3 16L4 16L4 18L3 18Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M6 2L9 2L9 3L10 3L10 4L13 4L13 5L9 5L9 4L7 4L7 3L6 3ZM15 2L16 2L16 3L15 3ZM15 3L15 4L14 4L14 3ZM9 8L11 8L11 9L17 9L17 10L18 10L18 11L19 11L19 12L17 12L17 11L15 11L15 10L11 10L11 11L9 11L9 12L7 12L7 13L6 13L6 14L3 14L3 13L4 13L4 11L5 11L5 10L7 10L7 9L9 9Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M4 2.5h0.5v.5h-0.5zM5.5 2.5h0.5v.5h-0.5zM8.5 2.5h0.5v.5h-0.5zM6.5 3h0.5v.5h-0.5zM8 3h0.5v.5h-0.5zM15.5 3h0.5v.5h-0.5zM6 3.5h0.5v.5h-0.5zM9.5 3.5h0.5v.5h-0.5zM14.5 3.5h0.5v.5h-0.5zM17 3.5h0.5v.5h-0.5zM9.5 4h0.5v.5h-0.5zM13.5 4h0.5v.5h-0.5zM13 4.5h1v.5h-1zM12.5 5h0.5v.5h-0.5zM16 5h0.5v.5h-0.5zM13 5.5h0.5v.5h-0.5zM10.5 6h0.5v.5h-0.5zM11 8h0.5v.5h-0.5zM14 8h0.5v.5h-0.5zM9 9h0.5v.5h-0.5zM12 9h0.5v.5h-0.5zM10 9.5h0.5v.5h-0.5zM13 9.5h0.5v.5h-0.5zM6.5 10h1.5v.5h-1.5zM9 10h0.5v.5h-0.5zM17.5 10h0.5v.5h-0.5zM16.5 10.5h1v.5h-1zM8 11h0.5v.5h-0.5zM16.5 11h0.5v.5h-0.5zM18 11h0.5v.5h-0.5zM11.5 11.5h0.5v.5h-0.5zM12 12h0.5v.5h-0.5zM7.5 12.5h0.5v.5h-0.5zM12.5 12.5h0.5v.5h-0.5zM9.5 13h0.5v.5h-0.5zM10 13.5h0.5v.5h-0.5zM3.5 14h1v.5h-1zM6 14h0.5v.5h-0.5zM20.5 14h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM11 14.5h0.5v.5h-0.5zM15 14.5h0.5v.5h-0.5zM17 14.5h1.5v.5h-1.5zM20 14.5h0.5v.5h-0.5zM3.5 15h0.5v.5h-0.5zM5 15.5h0.5v.5h-0.5zM13.5 15.5h0.5v.5h-0.5zM16 15.5h1v.5h-1zM18 15.5h0.5v.5h-0.5zM4.5 16h0.5v.5h-0.5zM10 16h0.5v.5h-0.5zM17 16h0.5v.5h-0.5zM11 16.5h0.5v.5h-0.5zM19 16.5h0.5v.5h-0.5zM11.5 17h0.5v.5h-0.5zM4 18h0.5v.5h-0.5zM9.5 18h0.5v.5h-0.5zM14 18.5h0.5v.5h-0.5zM10.5 19h0.5v.5h-0.5zM15.5 19h0.5v.5h-0.5zM18 19h0.5v.5h-0.5zM11 19.5h0.5v.5h-0.5zM16 19.5h0.5v.5h-0.5zM11.5 20.5h0.5v.5h-0.5zM12.5 21.5h0.5v.5h-0.5zM13.5 21.5h0.5v.5h-0.5zM10 22h1v.5h-1z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M6 2h0.5v.5h-0.5zM7.5 2h0.5v.5h-0.5zM15.5 2.5h0.5v.5h-0.5zM17 2.5h0.5v.5h-0.5zM8.5 3h0.5v.5h-0.5zM14 3h0.5v.5h-0.5zM9 3.5h0.5v.5h-0.5zM15.5 3.5h0.5v.5h-0.5zM8.5 4h0.5v.5h-0.5zM11.5 4h0.5v.5h-0.5zM14.5 4.5h0.5v.5h-0.5zM17 4.5h0.5v.5h-0.5zM9.5 5h0.5v.5h-0.5zM11 5.5h0.5v.5h-0.5zM11 6.5h0.5v.5h-0.5zM11 7h0.5v.5h-0.5zM12.5 7h0.5v.5h-0.5zM10 8.5h0.5v.5h-0.5zM13.5 8.5h0.5v.5h-0.5zM11.5 9h0.5v.5h-0.5zM9 9.5h0.5v.5h-0.5zM12 9.5h0.5v.5h-0.5zM10 10h0.5v.5h-0.5zM12 10h0.5v.5h-0.5zM12.5 10.5h0.5v.5h-0.5zM6.5 11h0.5v.5h-0.5zM13.5 11h0.5v.5h-0.5zM9.5 12h0.5v.5h-0.5zM15 12.5h0.5v.5h-0.5zM17.5 12.5h0.5v.5h-0.5zM19 12.5h0.5v.5h-0.5zM12 13h0.5v.5h-0.5zM14 13h0.5v.5h-0.5zM8.5 13.5h0.5v.5h-0.5zM11.5 13.5h0.5v.5h-0.5zM13.5 13.5h0.5v.5h-0.5zM18 13.5h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM10 14h0.5v.5h-0.5zM12 14h0.5v.5h-0.5zM3 14.5h0.5v.5h-0.5zM4.5 14.5h0.5v.5h-0.5zM8 14.5h0.5v.5h-0.5zM11.5 14.5h0.5v.5h-0.5zM15.5 14.5h0.5v.5h-0.5zM3 15h0.5v.5h-0.5zM7.5 15h0.5v.5h-0.5zM10 15h0.5v.5h-0.5zM19.5 15h0.5v.5h-0.5zM3.5 15.5h1v.5h-1zM7.5 15.5h0.5v.5h-0.5zM11.5 15.5h0.5v.5h-0.5zM12.5 15.5h0.5v.5h-0.5zM15 15.5h0.5v.5h-0.5zM17.5 15.5h0.5v.5h-0.5zM19.5 15.5h0.5v.5h-0.5zM7.5 16h0.5v.5h-0.5zM13.5 16h0.5v.5h-0.5zM15.5 16h0.5v.5h-0.5zM3 16.5h0.5v.5h-0.5zM6 16.5h0.5v.5h-0.5zM15.5 16.5h0.5v.5h-0.5zM16.5 16.5h0.5v.5h-0.5zM17.5 16.5h0.5v.5h-0.5zM18 17h0.5v.5h-0.5zM20.5 17h0.5v.5h-0.5zM4.5 17.5h0.5v.5h-0.5zM9 18h0.5v.5h-0.5zM13 18h0.5v.5h-0.5zM14.5 18h0.5v.5h-0.5zM5.5 18.5h0.5v.5h-0.5zM12 18.5h0.5v.5h-0.5zM12 19h1v.5h-1zM14 19h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5zM17.5 19.5h0.5v.5h-0.5zM11 20h0.5v.5h-0.5zM12.5 20.5h0.5v.5h-0.5zM13.5 20.5h0.5v.5h-0.5zM15.5 20.5h0.5v.5h-0.5zM18 20.5h0.5v.5h-0.5zM16 21h0.5v.5h-0.5zM13 22.5h0.5v.5h-0.5zM14.5 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "onigiri": [
    {
      "d": "M14 3L15 3L15 5L14 5ZM15 5L16 5L16 7L15 7ZM16 7L17 7L17 8L16 8ZM17 9L18 9L18 10L17 10ZM18 10L19 10L19 12L18 12ZM19 12L20 12L20 13L19 13ZM20 14L21 14L21 15L22 15L22 21L21 21L21 22L3 22L3 21L2 21L2 19L3 19L3 20L19 20L19 19L20 19Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M9 3L14 3L14 5L11 5L11 7L10 7L10 9L9 9L9 11L8 11L8 12L7 12L7 14L4 14L4 12L5 12L5 10L6 10L6 9L7 9L7 7L8 7L8 5L9 5ZM16 8L17 8L17 9L16 9ZM17 10L18 10L18 11L17 11ZM19 13L20 13L20 14L19 14Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M10.5 3h0.5v.5h-0.5zM13 4h0.5v.5h-0.5zM11.5 4.5h0.5v.5h-0.5zM13.5 5h0.5v.5h-0.5zM11.5 5.5h0.5v.5h-0.5zM8 6h0.5v.5h-0.5zM10 6.5h0.5v.5h-0.5zM7 7h0.5v.5h-0.5zM8.5 7h0.5v.5h-0.5zM11 7h0.5v.5h-0.5zM8 8h0.5v.5h-0.5zM13.5 8h0.5v.5h-0.5zM16.5 8h0.5v.5h-0.5zM12.5 8.5h0.5v.5h-0.5zM14.5 9h0.5v.5h-0.5zM15.5 9h1v.5h-1zM10 9.5h0.5v.5h-0.5zM10 10h0.5v.5h-0.5zM16 10h0.5v.5h-0.5zM9 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM5 11h1v.5h-1zM11 11h0.5v.5h-0.5zM13.5 11h0.5v.5h-0.5zM18 11h0.5v.5h-0.5zM8 11.5h0.5v.5h-0.5zM7.5 12h0.5v.5h-0.5zM11.5 12.5h0.5v.5h-0.5zM7 13h0.5v.5h-0.5zM10 13h0.5v.5h-0.5zM19 13.5h0.5v.5h-0.5zM8.5 14h0.5v.5h-0.5zM16 14h0.5v.5h-0.5zM4.5 14.5h0.5v.5h-0.5zM11.5 14.5h0.5v.5h-0.5zM8.5 15h0.5v.5h-0.5zM12.5 15h0.5v.5h-0.5zM13.5 15h0.5v.5h-0.5zM15 15h0.5v.5h-0.5zM21.5 15.5h0.5v.5h-0.5zM3 16h0.5v.5h-0.5zM7.5 16h0.5v.5h-0.5zM14.5 16h0.5v.5h-0.5zM3.5 16.5h0.5v.5h-0.5zM11 16.5h1v.5h-1zM14.5 16.5h0.5v.5h-0.5zM20.5 16.5h0.5v.5h-0.5zM3 17h0.5v.5h-0.5zM9 17h0.5v.5h-0.5zM10.5 17h0.5v.5h-0.5zM16 17h0.5v.5h-0.5zM5.5 17.5h0.5v.5h-0.5zM21 17.5h0.5v.5h-0.5zM2.5 18h0.5v.5h-0.5zM5 18h0.5v.5h-0.5zM7.5 18h0.5v.5h-0.5zM10 18h0.5v.5h-0.5zM13.5 18h0.5v.5h-0.5zM16.5 18h0.5v.5h-0.5zM6 18.5h0.5v.5h-0.5zM19 18.5h0.5v.5h-0.5zM2.5 19h0.5v.5h-0.5zM3.5 19h0.5v.5h-0.5zM20 19h0.5v.5h-0.5zM7.5 19.5h0.5v.5h-0.5zM3 20h0.5v.5h-0.5zM4.5 20h0.5v.5h-0.5zM6 20h0.5v.5h-0.5zM12.5 20h0.5v.5h-0.5zM2 20.5h0.5v.5h-0.5zM3 20.5h0.5v.5h-0.5zM5.5 20.5h0.5v.5h-0.5zM13.5 20.5h0.5v.5h-0.5zM14.5 20.5h0.5v.5h-0.5zM15.5 20.5h0.5v.5h-0.5zM19 20.5h1v.5h-1zM21.5 20.5h0.5v.5h-0.5zM20.5 21h0.5v.5h-0.5zM3 21.5h0.5v.5h-0.5zM4.5 21.5h1v.5h-1zM7.5 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M9.5 3h0.5v.5h-0.5zM11.5 3h0.5v.5h-0.5zM14.5 3h0.5v.5h-0.5zM10.5 3.5h0.5v.5h-0.5zM11.5 3.5h0.5v.5h-0.5zM9.5 4h0.5v.5h-0.5zM9 4.5h0.5v.5h-0.5zM12 4.5h0.5v.5h-0.5zM9 5.5h0.5v.5h-0.5zM12.5 5.5h0.5v.5h-0.5zM9.5 6h0.5v.5h-0.5zM11.5 6h0.5v.5h-0.5zM14.5 6h0.5v.5h-0.5zM15 6.5h0.5v.5h-0.5zM16.5 7h0.5v.5h-0.5zM7.5 8h0.5v.5h-0.5zM13 8h0.5v.5h-0.5zM9.5 9h0.5v.5h-0.5zM17 9h1v.5h-1zM11 10h0.5v.5h-0.5zM12 10.5h0.5v.5h-0.5zM13.5 10.5h1v.5h-1zM10 11h0.5v.5h-0.5zM16.5 11h0.5v.5h-0.5zM10.5 11.5h0.5v.5h-0.5zM14 11.5h0.5v.5h-0.5zM10 12h0.5v.5h-0.5zM11 12h0.5v.5h-0.5zM15.5 12h0.5v.5h-0.5zM8 12.5h0.5v.5h-0.5zM14 12.5h0.5v.5h-0.5zM16.5 12.5h0.5v.5h-0.5zM10.5 13h0.5v.5h-0.5zM18.5 13h0.5v.5h-0.5zM4 13.5h1.5v.5h-1.5zM3.5 14h1v.5h-1zM12.5 14h0.5v.5h-0.5zM13.5 14h0.5v.5h-0.5zM9.5 14.5h0.5v.5h-0.5zM14.5 14.5h0.5v.5h-0.5zM17.5 14.5h0.5v.5h-0.5zM19 14.5h0.5v.5h-0.5zM20 14.5h0.5v.5h-0.5zM3 15h0.5v.5h-0.5zM6 15h0.5v.5h-0.5zM8 15h0.5v.5h-0.5zM19 15h0.5v.5h-0.5zM7 15.5h0.5v.5h-0.5zM12 15.5h0.5v.5h-0.5zM16 15.5h0.5v.5h-0.5zM20 15.5h0.5v.5h-0.5zM11 16h0.5v.5h-0.5zM12 16h0.5v.5h-0.5zM16 16h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM12 16.5h0.5v.5h-0.5zM21 16.5h0.5v.5h-0.5zM2.5 17h0.5v.5h-0.5zM6.5 17h0.5v.5h-0.5zM8.5 17h0.5v.5h-0.5zM14.5 17h0.5v.5h-0.5zM21.5 17h0.5v.5h-0.5zM2 17.5h0.5v.5h-0.5zM8.5 17.5h1v.5h-1zM17 17.5h1v.5h-1zM6.5 18h1v.5h-1zM16 18h0.5v.5h-0.5zM2 18.5h1v.5h-1zM13.5 18.5h0.5v.5h-0.5zM16 18.5h0.5v.5h-0.5zM6 19h1v.5h-1zM19.5 19h0.5v.5h-0.5zM4 19.5h0.5v.5h-0.5zM9 19.5h0.5v.5h-0.5zM10 19.5h0.5v.5h-0.5zM17 19.5h0.5v.5h-0.5zM18 19.5h0.5v.5h-0.5zM2 20h0.5v.5h-0.5zM11 20h1.5v.5h-1.5zM5 20.5h0.5v.5h-0.5zM8.5 20.5h1v.5h-1zM10 20.5h0.5v.5h-0.5zM17.5 20.5h0.5v.5h-0.5zM6.5 21h0.5v.5h-0.5zM8 21h0.5v.5h-0.5zM15.5 21h0.5v.5h-0.5zM17 21h0.5v.5h-0.5zM6.5 21.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "wisp": [
    {
      "d": "M16 3L17 3L17 4L16 4ZM17 4L18 4L18 6L19 6L19 11L18 11L18 10L17 10ZM19 12L20 12L20 13L21 13L21 16L19 16L19 22L18 22L18 23L16 23L16 22L15 22L15 20L17 20L17 14L19 14ZM3 14L5 14L5 16L3 16ZM7 18L8 18L8 20L9 20L9 22L8 22L8 23L6 23L6 22L5 22L5 20L7 20ZM9 18L10 18L10 20L9 20ZM12 18L13 18L13 20L14 20L14 22L13 22L13 23L11 23L11 22L10 22L10 20L12 20ZM14 18L15 18L15 20L14 20Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M9 2L15 2L15 3L16 3L16 4L17 4L17 5L15 5L15 4L11 4L11 5L9 5L9 6L8 6L8 8L7 8L7 14L3 14L3 13L4 13L4 12L5 12L5 6L6 6L6 4L7 4L7 3L9 3Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M9 2h0.5v.5h-0.5zM10.5 2h0.5v.5h-0.5zM11 3h0.5v.5h-0.5zM9 3.5h0.5v.5h-0.5zM13.5 3.5h0.5v.5h-0.5zM6 4h1v.5h-1zM7 4.5h0.5v.5h-0.5zM8 4.5h0.5v.5h-0.5zM10 4.5h0.5v.5h-0.5zM10 5.5h0.5v.5h-0.5zM12 5.5h0.5v.5h-0.5zM14 5.5h0.5v.5h-0.5zM15 6h0.5v.5h-0.5zM13.5 7h0.5v.5h-0.5zM18 7h1v.5h-1zM6.5 7.5h1v.5h-1zM9.5 7.5h0.5v.5h-0.5zM13.5 7.5h0.5v.5h-0.5zM6 8h1v.5h-1zM10 8h0.5v.5h-0.5zM11.5 8h0.5v.5h-0.5zM10 8.5h0.5v.5h-0.5zM13 8.5h1v.5h-1zM18 8.5h0.5v.5h-0.5zM5 9h0.5v.5h-0.5zM12 9h0.5v.5h-0.5zM8.5 9.5h0.5v.5h-0.5zM17 9.5h0.5v.5h-0.5zM6 10h1v.5h-1zM12.5 10h0.5v.5h-0.5zM15.5 10h1v.5h-1zM9 10.5h0.5v.5h-0.5zM14 10.5h0.5v.5h-0.5zM17.5 10.5h0.5v.5h-0.5zM17 11h0.5v.5h-0.5zM5.5 11.5h0.5v.5h-0.5zM8 11.5h0.5v.5h-0.5zM13.5 11.5h0.5v.5h-0.5zM11 12h1.5v.5h-1.5zM19 12h0.5v.5h-0.5zM8 12.5h0.5v.5h-0.5zM11 12.5h0.5v.5h-0.5zM17 12.5h0.5v.5h-0.5zM6.5 13h0.5v.5h-0.5zM9 13h0.5v.5h-0.5zM12.5 13h0.5v.5h-0.5zM13.5 13h0.5v.5h-0.5zM18.5 13h0.5v.5h-0.5zM10 13.5h0.5v.5h-0.5zM16 13.5h0.5v.5h-0.5zM20 13.5h0.5v.5h-0.5zM9 14h0.5v.5h-0.5zM13.5 14h0.5v.5h-0.5zM18 14h1.5v.5h-1.5zM5 14.5h0.5v.5h-0.5zM18 14.5h0.5v.5h-0.5zM3.5 15h0.5v.5h-0.5zM4.5 15h0.5v.5h-0.5zM7 15h0.5v.5h-0.5zM17 15h0.5v.5h-0.5zM20 15h0.5v.5h-0.5zM8 15.5h0.5v.5h-0.5zM15 16h0.5v.5h-0.5zM17 16h0.5v.5h-0.5zM13 16.5h0.5v.5h-0.5zM15 16.5h0.5v.5h-0.5zM11.5 17h0.5v.5h-0.5zM14.5 17h0.5v.5h-0.5zM6.5 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM9 18h0.5v.5h-0.5zM11.5 18h1v.5h-1zM5 18.5h1v.5h-1zM6.5 18.5h0.5v.5h-0.5zM11 19h0.5v.5h-0.5zM12.5 19h0.5v.5h-0.5zM18.5 19h0.5v.5h-0.5zM5.5 20h0.5v.5h-0.5zM5 21h0.5v.5h-0.5zM15 21h0.5v.5h-0.5zM7.5 21.5h0.5v.5h-0.5zM15 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M14 2.5h0.5v.5h-0.5zM15 3h0.5v.5h-0.5zM11.5 3.5h0.5v.5h-0.5zM15.5 3.5h0.5v.5h-0.5zM16.5 3.5h0.5v.5h-0.5zM17.5 4.5h0.5v.5h-0.5zM12 5h0.5v.5h-0.5zM16.5 5h0.5v.5h-0.5zM7 5.5h0.5v.5h-0.5zM13.5 5.5h0.5v.5h-0.5zM11 6h0.5v.5h-0.5zM12.5 6h0.5v.5h-0.5zM17.5 6h0.5v.5h-0.5zM5.5 6.5h0.5v.5h-0.5zM7.5 6.5h1v.5h-1zM10 6.5h0.5v.5h-0.5zM7.5 7h0.5v.5h-0.5zM14.5 7h0.5v.5h-0.5zM15.5 7h0.5v.5h-0.5zM16 7.5h0.5v.5h-0.5zM16.5 8h0.5v.5h-0.5zM12.5 8.5h0.5v.5h-0.5zM16.5 8.5h0.5v.5h-0.5zM18.5 8.5h0.5v.5h-0.5zM8.5 9h1v.5h-1zM6 9.5h0.5v.5h-0.5zM15 9.5h1v.5h-1zM12 10h0.5v.5h-0.5zM13 10h0.5v.5h-0.5zM7.5 11h0.5v.5h-0.5zM9.5 11h0.5v.5h-0.5zM12 11h0.5v.5h-0.5zM15 11h0.5v.5h-0.5zM6 11.5h0.5v.5h-0.5zM12.5 11.5h0.5v.5h-0.5zM14 11.5h0.5v.5h-0.5zM18 12h1v.5h-1zM18.5 12.5h0.5v.5h-0.5zM3 13h0.5v.5h-0.5zM4 13h0.5v.5h-0.5zM5.5 13h0.5v.5h-0.5zM8.5 13h0.5v.5h-0.5zM10.5 13h0.5v.5h-0.5zM20.5 13h0.5v.5h-0.5zM15.5 13.5h0.5v.5h-0.5zM10 14h0.5v.5h-0.5zM20 14.5h0.5v.5h-0.5zM9.5 15h0.5v.5h-0.5zM11 15h0.5v.5h-0.5zM15.5 15h0.5v.5h-0.5zM7.5 15.5h0.5v.5h-0.5zM16 15.5h0.5v.5h-0.5zM11 16h0.5v.5h-0.5zM7 16.5h0.5v.5h-0.5zM13.5 16.5h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM13.5 17h0.5v.5h-0.5zM18 17h0.5v.5h-0.5zM9 17.5h0.5v.5h-0.5zM10.5 17.5h0.5v.5h-0.5zM16 17.5h0.5v.5h-0.5zM17.5 18h0.5v.5h-0.5zM8 18.5h0.5v.5h-0.5zM10.5 18.5h0.5v.5h-0.5zM18.5 18.5h0.5v.5h-0.5zM18 19h0.5v.5h-0.5zM5 20h0.5v.5h-0.5zM10 20.5h0.5v.5h-0.5zM6.5 21h0.5v.5h-0.5zM11 21h0.5v.5h-0.5zM18 21h0.5v.5h-0.5zM7 22.5h0.5v.5h-0.5zM16.5 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "saucer": [
    {
      "d": "M16 6L17 6L17 7L18 7L18 9L16 9ZM21 12L22 12L22 13L23 13L23 16L21 16L21 17L18 17L18 19L19 19L19 21L20 21L20 22L18 22L18 20L17 20L17 18L7 18L7 20L6 20L6 22L4 22L4 21L5 21L5 19L6 19L6 17L3 17L3 16L1 16L1 14L3 14L3 15L6 15L6 16L16 16L16 15L19 15L19 14L21 14Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M9 4L15 4L15 5L16 5L16 7L15 7L15 6L11 6L11 7L10 7L10 8L9 8L9 9L8 9L8 13L6 13L6 14L1 14L1 13L2 13L2 12L4 12L4 11L6 11L6 7L7 7L7 6L8 6L8 5L9 5ZM18 11L20 11L20 12L21 12L21 14L20 14L20 13L18 13Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M11.5 4h0.5v.5h-0.5zM12.5 4h0.5v.5h-0.5zM11 5h0.5v.5h-0.5zM13 5h0.5v.5h-0.5zM13 5.5h0.5v.5h-0.5zM10.5 6h0.5v.5h-0.5zM16 6h0.5v.5h-0.5zM13.5 6.5h0.5v.5h-0.5zM6 7.5h0.5v.5h-0.5zM14.5 7.5h0.5v.5h-0.5zM7 8h0.5v.5h-0.5zM8.5 8h0.5v.5h-0.5zM10 8h0.5v.5h-0.5zM6 8.5h0.5v.5h-0.5zM11 8.5h0.5v.5h-0.5zM12.5 8.5h0.5v.5h-0.5zM14 8.5h0.5v.5h-0.5zM11.5 9h0.5v.5h-0.5zM12.5 9h1v.5h-1zM15 9h0.5v.5h-0.5zM17.5 9.5h0.5v.5h-0.5zM12 10h0.5v.5h-0.5zM6 10.5h0.5v.5h-0.5zM7.5 10.5h0.5v.5h-0.5zM16.5 10.5h0.5v.5h-0.5zM17.5 10.5h0.5v.5h-0.5zM5.5 11h0.5v.5h-0.5zM14.5 11h2v.5h-2zM14 11.5h0.5v.5h-0.5zM17 11.5h0.5v.5h-0.5zM18 11.5h0.5v.5h-0.5zM19 11.5h0.5v.5h-0.5zM4.5 12.5h1v.5h-1zM14 12.5h0.5v.5h-0.5zM20.5 12.5h0.5v.5h-0.5zM3 13h0.5v.5h-0.5zM5 13h1v.5h-1zM7.5 13h0.5v.5h-0.5zM12.5 13h0.5v.5h-0.5zM20.5 13h0.5v.5h-0.5zM22 13h1v.5h-1zM2 13.5h0.5v.5h-0.5zM9 13.5h1v.5h-1zM13 13.5h0.5v.5h-0.5zM18 13.5h1.5v.5h-1.5zM22.5 13.5h0.5v.5h-0.5zM5.5 14h1v.5h-1zM5 14.5h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM13 14.5h1v.5h-1zM9.5 15h0.5v.5h-0.5zM13.5 15h0.5v.5h-0.5zM2 15.5h0.5v.5h-0.5zM10.5 15.5h0.5v.5h-0.5zM14 15.5h0.5v.5h-0.5zM20 15.5h0.5v.5h-0.5zM6.5 16h0.5v.5h-0.5zM15 16h0.5v.5h-0.5zM16 16h0.5v.5h-0.5zM20 16h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM8 16.5h0.5v.5h-0.5zM13 16.5h0.5v.5h-0.5zM20 16.5h0.5v.5h-0.5zM7.5 17h0.5v.5h-0.5zM14.5 17h0.5v.5h-0.5zM17.5 17h0.5v.5h-0.5zM9 17.5h0.5v.5h-0.5zM5 19h0.5v.5h-0.5zM18 21h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M14 4.5h0.5v.5h-0.5zM12.5 5h0.5v.5h-0.5zM12 6h0.5v.5h-0.5zM13.5 6h1.5v.5h-1.5zM8 6.5h1v.5h-1zM8 7h0.5v.5h-0.5zM9.5 7h0.5v.5h-0.5zM12 7h0.5v.5h-0.5zM15.5 7h0.5v.5h-0.5zM12 7.5h0.5v.5h-0.5zM15.5 7.5h0.5v.5h-0.5zM17.5 7.5h0.5v.5h-0.5zM9.5 8h0.5v.5h-0.5zM11.5 8.5h0.5v.5h-0.5zM9 9h0.5v.5h-0.5zM13.5 9h0.5v.5h-0.5zM14.5 9h0.5v.5h-0.5zM6.5 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM16 9.5h0.5v.5h-0.5zM11 10h0.5v.5h-0.5zM9.5 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM4.5 11h0.5v.5h-0.5zM7.5 11h0.5v.5h-0.5zM13 11h0.5v.5h-0.5zM8.5 11.5h0.5v.5h-0.5zM13 11.5h0.5v.5h-0.5zM15.5 11.5h0.5v.5h-0.5zM6.5 12h0.5v.5h-0.5zM7.5 12h0.5v.5h-0.5zM10 12h0.5v.5h-0.5zM11.5 12h0.5v.5h-0.5zM13 12h0.5v.5h-0.5zM15 12h0.5v.5h-0.5zM19.5 12h0.5v.5h-0.5zM3.5 12.5h0.5v.5h-0.5zM9.5 12.5h1v.5h-1zM15.5 12.5h0.5v.5h-0.5zM1.5 13h0.5v.5h-0.5zM4.5 13h0.5v.5h-0.5zM17 13h0.5v.5h-0.5zM1 13.5h0.5v.5h-0.5zM11 13.5h0.5v.5h-0.5zM21.5 13.5h0.5v.5h-0.5zM2 14h0.5v.5h-0.5zM16 14h0.5v.5h-0.5zM3.5 14.5h0.5v.5h-0.5zM11.5 14.5h0.5v.5h-0.5zM14 14.5h0.5v.5h-0.5zM15 14.5h0.5v.5h-0.5zM16 14.5h0.5v.5h-0.5zM17.5 14.5h0.5v.5h-0.5zM22.5 14.5h0.5v.5h-0.5zM8.5 15h0.5v.5h-0.5zM18 15h0.5v.5h-0.5zM3.5 15.5h0.5v.5h-0.5zM12 15.5h0.5v.5h-0.5zM19 15.5h0.5v.5h-0.5zM22.5 15.5h0.5v.5h-0.5zM8.5 16h0.5v.5h-0.5zM17.5 16h0.5v.5h-0.5zM9.5 16.5h0.5v.5h-0.5zM11 16.5h0.5v.5h-0.5zM14 16.5h0.5v.5h-0.5zM20.5 16.5h0.5v.5h-0.5zM6.5 17h0.5v.5h-0.5zM9 17h0.5v.5h-0.5zM10 17h0.5v.5h-0.5zM12 17h0.5v.5h-0.5zM8 17.5h0.5v.5h-0.5zM10 17.5h0.5v.5h-0.5zM11.5 17.5h1v.5h-1zM13 17.5h0.5v.5h-0.5zM16.5 17.5h0.5v.5h-0.5zM5 20.5h0.5v.5h-0.5zM18 20.5h0.5v.5h-0.5zM5 21h0.5v.5h-0.5zM18.5 21.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "acorn": [
    {
      "d": "M11 1L13 1L13 2L11 2ZM20 6L21 6L21 7L22 7L22 10L21 10L21 11L20 11L20 12L19 12L19 13L20 13L20 17L19 17L19 19L18 19L18 20L17 20L17 21L16 21L16 22L13 22L13 23L11 23L11 22L8 22L8 21L7 21L7 20L6 20L6 19L5 19L5 17L6 17L6 18L7 18L7 19L8 19L8 20L14 20L14 19L15 19L15 18L16 18L16 17L17 17L17 15L18 15L18 11L17 11L17 10L18 10L18 9L19 9L19 8L20 8ZM2 8L3 8L3 9L4 9L4 10L5 10L5 11L3 11L3 10L2 10ZM4 15L5 15L5 17L4 17Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M11 2L13 2L13 4L17 4L17 5L20 5L20 7L17 7L17 6L9 6L9 7L6 7L6 8L5 8L5 9L3 9L3 8L2 8L2 7L3 7L3 6L4 6L4 5L7 5L7 4L11 4ZM4 13L6 13L6 14L4 14Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M11 1h0.5v.5h-0.5zM12.5 1h0.5v.5h-0.5zM12 1.5h0.5v.5h-0.5zM10.5 4h0.5v.5h-0.5zM9 4.5h0.5v.5h-0.5zM11.5 5h0.5v.5h-0.5zM13 5.5h0.5v.5h-0.5zM18.5 5.5h1v.5h-1zM4.5 6h0.5v.5h-0.5zM9.5 6h0.5v.5h-0.5zM6.5 6.5h0.5v.5h-0.5zM8.5 6.5h0.5v.5h-0.5zM14.5 6.5h1v.5h-1zM16.5 6.5h0.5v.5h-0.5zM18.5 6.5h0.5v.5h-0.5zM2 7h0.5v.5h-0.5zM6 7h0.5v.5h-0.5zM13.5 7h1v.5h-1zM20 7h0.5v.5h-0.5zM2 7.5h0.5v.5h-0.5zM3 7.5h0.5v.5h-0.5zM12.5 7.5h1v.5h-1zM21 7.5h0.5v.5h-0.5zM4 8h0.5v.5h-0.5zM9 8h0.5v.5h-0.5zM11 8h0.5v.5h-0.5zM20.5 8h0.5v.5h-0.5zM3 8.5h0.5v.5h-0.5zM20 8.5h0.5v.5h-0.5zM21 8.5h0.5v.5h-0.5zM18.5 9h0.5v.5h-0.5zM20 9h0.5v.5h-0.5zM8 9.5h0.5v.5h-0.5zM10 9.5h0.5v.5h-0.5zM7.5 10h0.5v.5h-0.5zM9.5 10h0.5v.5h-0.5zM11 10h0.5v.5h-0.5zM12.5 10h0.5v.5h-0.5zM11 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM14.5 10.5h0.5v.5h-0.5zM16 11h0.5v.5h-0.5zM17 11h1v.5h-1zM9.5 11.5h0.5v.5h-0.5zM11 11.5h0.5v.5h-0.5zM14.5 12h0.5v.5h-0.5zM7 12.5h0.5v.5h-0.5zM9.5 12.5h0.5v.5h-0.5zM7 13h0.5v.5h-0.5zM12.5 13h0.5v.5h-0.5zM5 13.5h0.5v.5h-0.5zM14 13.5h0.5v.5h-0.5zM17 13.5h0.5v.5h-0.5zM11.5 14h0.5v.5h-0.5zM6.5 14.5h0.5v.5h-0.5zM9.5 14.5h0.5v.5h-0.5zM14.5 14.5h0.5v.5h-0.5zM4.5 15h0.5v.5h-0.5zM11 15h0.5v.5h-0.5zM12 15h0.5v.5h-0.5zM4 15.5h0.5v.5h-0.5zM15.5 15.5h0.5v.5h-0.5zM8.5 16h0.5v.5h-0.5zM14.5 16h0.5v.5h-0.5zM14.5 16.5h0.5v.5h-0.5zM6 17h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM5 17.5h0.5v.5h-0.5zM11 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM10 18h1v.5h-1zM15 18h0.5v.5h-0.5zM15 18.5h0.5v.5h-0.5zM6 19h0.5v.5h-0.5zM14.5 19h0.5v.5h-0.5zM10 19.5h0.5v.5h-0.5zM15 19.5h0.5v.5h-0.5zM7 20h0.5v.5h-0.5zM14 20h0.5v.5h-0.5zM15.5 20h0.5v.5h-0.5zM7.5 20.5h0.5v.5h-0.5zM9 20.5h0.5v.5h-0.5zM14.5 21h0.5v.5h-0.5zM9.5 21.5h1v.5h-1z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M11.5 3.5h0.5v.5h-0.5zM12 4h0.5v.5h-0.5zM12.5 4.5h0.5v.5h-0.5zM5 5h0.5v.5h-0.5zM19 5h0.5v.5h-0.5zM4 5.5h0.5v.5h-0.5zM19.5 5.5h0.5v.5h-0.5zM16 6h0.5v.5h-0.5zM20.5 6h0.5v.5h-0.5zM7 6.5h0.5v.5h-0.5zM9.5 6.5h0.5v.5h-0.5zM11 6.5h0.5v.5h-0.5zM20.5 6.5h0.5v.5h-0.5zM10.5 7h0.5v.5h-0.5zM19 7h0.5v.5h-0.5zM2.5 7.5h0.5v.5h-0.5zM9 7.5h0.5v.5h-0.5zM18.5 8h0.5v.5h-0.5zM4 8.5h0.5v.5h-0.5zM8.5 8.5h0.5v.5h-0.5zM14.5 8.5h0.5v.5h-0.5zM17 8.5h0.5v.5h-0.5zM20.5 8.5h0.5v.5h-0.5zM2 9h0.5v.5h-0.5zM4.5 9h0.5v.5h-0.5zM8.5 9h0.5v.5h-0.5zM11 9h1v.5h-1zM15.5 9h0.5v.5h-0.5zM3 9.5h0.5v.5h-0.5zM3.5 10.5h0.5v.5h-0.5zM15 10.5h0.5v.5h-0.5zM18 10.5h1v.5h-1zM19.5 10.5h0.5v.5h-0.5zM12 11.5h0.5v.5h-0.5zM14 12h0.5v.5h-0.5zM18 12h0.5v.5h-0.5zM5 12.5h0.5v.5h-0.5zM13.5 12.5h0.5v.5h-0.5zM15 12.5h0.5v.5h-0.5zM7.5 13h0.5v.5h-0.5zM13.5 13h0.5v.5h-0.5zM17.5 13h0.5v.5h-0.5zM18.5 13h0.5v.5h-0.5zM13 13.5h0.5v.5h-0.5zM10 14.5h0.5v.5h-0.5zM12 14.5h0.5v.5h-0.5zM8.5 15h0.5v.5h-0.5zM19 15h0.5v.5h-0.5zM11.5 15.5h1v.5h-1zM13.5 15.5h0.5v.5h-0.5zM16.5 15.5h0.5v.5h-0.5zM18.5 15.5h0.5v.5h-0.5zM4 16h0.5v.5h-0.5zM8 16h0.5v.5h-0.5zM9 16h0.5v.5h-0.5zM13.5 16h0.5v.5h-0.5zM19.5 16h0.5v.5h-0.5zM4 16.5h0.5v.5h-0.5zM6 16.5h0.5v.5h-0.5zM9 16.5h1v.5h-1zM9 17h0.5v.5h-0.5zM13.5 17h0.5v.5h-0.5zM11.5 17.5h0.5v.5h-0.5zM16.5 17.5h1v.5h-1zM13.5 18h0.5v.5h-0.5zM7.5 18.5h0.5v.5h-0.5zM12 18.5h1v.5h-1zM18 18.5h0.5v.5h-0.5zM9.5 19.5h0.5v.5h-0.5zM11 19.5h0.5v.5h-0.5zM15.5 19.5h0.5v.5h-0.5zM9 20h0.5v.5h-0.5zM10 20h0.5v.5h-0.5zM12 20h0.5v.5h-0.5zM10.5 20.5h0.5v.5h-0.5zM12 20.5h0.5v.5h-0.5zM11 21h1v.5h-1zM12.5 21h0.5v.5h-0.5zM15.5 21h0.5v.5h-0.5zM12.5 21.5h0.5v.5h-0.5zM11 22h0.5v.5h-0.5zM12 22h0.5v.5h-0.5zM11 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "mushroom": [
    {
      "d": "M20 6L21 6L21 7L20 7ZM21 7L22 7L22 9L23 9L23 13L16 13L16 21L15 21L15 22L14 22L14 23L10 23L10 22L9 22L9 21L8 21L8 19L9 19L9 20L10 20L10 21L12 21L12 20L13 20L13 19L14 19L14 11L21 11ZM1 11L8 11L8 13L1 13Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M8 3L16 3L16 4L19 4L19 5L20 5L20 7L19 7L19 6L16 6L16 5L10 5L10 6L7 6L7 7L6 7L6 8L5 8L5 9L4 9L4 11L1 11L1 9L2 9L2 7L3 7L3 6L4 6L4 5L5 5L5 4L8 4ZM20 7L21 7L21 8L20 8Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M8 3.5h0.5v.5h-0.5zM15.5 3.5h0.5v.5h-0.5zM5 4h0.5v.5h-0.5zM15 4h0.5v.5h-0.5zM9 4.5h0.5v.5h-0.5zM10 4.5h0.5v.5h-0.5zM15 4.5h0.5v.5h-0.5zM16.5 4.5h0.5v.5h-0.5zM17.5 4.5h0.5v.5h-0.5zM7 5h0.5v.5h-0.5zM8 5.5h0.5v.5h-0.5zM11.5 6h0.5v.5h-0.5zM14 6h0.5v.5h-0.5zM16.5 6h0.5v.5h-0.5zM3 6.5h0.5v.5h-0.5zM10.5 7h0.5v.5h-0.5zM11.5 7h0.5v.5h-0.5zM4.5 7.5h0.5v.5h-0.5zM6 7.5h0.5v.5h-0.5zM19 7.5h0.5v.5h-0.5zM6.5 8h0.5v.5h-0.5zM7.5 8h0.5v.5h-0.5zM13.5 8h0.5v.5h-0.5zM17.5 8h0.5v.5h-0.5zM18.5 8h0.5v.5h-0.5zM3 8.5h0.5v.5h-0.5zM8 8.5h0.5v.5h-0.5zM18.5 8.5h0.5v.5h-0.5zM19.5 8.5h1v.5h-1zM5 9h0.5v.5h-0.5zM7.5 9h0.5v.5h-0.5zM10.5 9h1v.5h-1zM14 9h0.5v.5h-0.5zM6.5 9.5h1v.5h-1zM11.5 10h0.5v.5h-0.5zM12.5 10h1v.5h-1zM14.5 10.5h0.5v.5h-0.5zM20 10.5h0.5v.5h-0.5zM20.5 11h0.5v.5h-0.5zM1.5 11.5h0.5v.5h-0.5zM7 11.5h0.5v.5h-0.5zM10 11.5h0.5v.5h-0.5zM15.5 11.5h0.5v.5h-0.5zM19 11.5h0.5v.5h-0.5zM6.5 12h0.5v.5h-0.5zM13.5 12h0.5v.5h-0.5zM9.5 12.5h0.5v.5h-0.5zM10.5 12.5h0.5v.5h-0.5zM17.5 12.5h0.5v.5h-0.5zM20 12.5h0.5v.5h-0.5zM8 13h0.5v.5h-0.5zM13 13h0.5v.5h-0.5zM15 13h0.5v.5h-0.5zM12 13.5h0.5v.5h-0.5zM13.5 13.5h0.5v.5h-0.5zM15 13.5h0.5v.5h-0.5zM10 14h1v.5h-1zM14 14h0.5v.5h-0.5zM11 14.5h0.5v.5h-0.5zM15 14.5h0.5v.5h-0.5zM10 15h0.5v.5h-0.5zM12 15h0.5v.5h-0.5zM14 15.5h0.5v.5h-0.5zM15.5 16h0.5v.5h-0.5zM13 16.5h0.5v.5h-0.5zM9 17h0.5v.5h-0.5zM10 17h0.5v.5h-0.5zM12 17.5h0.5v.5h-0.5zM12 18.5h0.5v.5h-0.5zM13 19.5h0.5v.5h-0.5zM13 20.5h1v.5h-1zM9.5 21.5h0.5v.5h-0.5zM12 21.5h0.5v.5h-0.5zM14.5 21.5h0.5v.5h-0.5zM13.5 22h0.5v.5h-0.5zM11.5 22.5h0.5v.5h-0.5zM13.5 22.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M11 3.5h0.5v.5h-0.5zM6 4h0.5v.5h-0.5zM8 4h0.5v.5h-0.5zM14.5 4h0.5v.5h-0.5zM18 4h0.5v.5h-0.5zM18.5 4.5h0.5v.5h-0.5zM13 5h0.5v.5h-0.5zM17.5 5h0.5v.5h-0.5zM18.5 5h0.5v.5h-0.5zM7.5 5.5h0.5v.5h-0.5zM11 5.5h0.5v.5h-0.5zM16.5 5.5h0.5v.5h-0.5zM6.5 6h0.5v.5h-0.5zM8.5 6h0.5v.5h-0.5zM13.5 6h0.5v.5h-0.5zM5 6.5h0.5v.5h-0.5zM9 6.5h0.5v.5h-0.5zM14 6.5h0.5v.5h-0.5zM17 6.5h0.5v.5h-0.5zM2.5 7h1.5v.5h-1.5zM8.5 7h0.5v.5h-0.5zM5 7.5h0.5v.5h-0.5zM9.5 7.5h0.5v.5h-0.5zM15 7.5h0.5v.5h-0.5zM19.5 7.5h1v.5h-1zM12 8h0.5v.5h-0.5zM5.5 8.5h0.5v.5h-0.5zM2.5 9h0.5v.5h-0.5zM17 9h0.5v.5h-0.5zM6 9.5h0.5v.5h-0.5zM9 9.5h1v.5h-1zM13.5 9.5h1v.5h-1zM16 9.5h0.5v.5h-0.5zM22 9.5h0.5v.5h-0.5zM9 10h0.5v.5h-0.5zM10 10h0.5v.5h-0.5zM19.5 10h0.5v.5h-0.5zM1.5 10.5h0.5v.5h-0.5zM2.5 10.5h0.5v.5h-0.5zM5 10.5h1v.5h-1zM2.5 11h0.5v.5h-0.5zM4 11h0.5v.5h-0.5zM10 11h0.5v.5h-0.5zM12.5 11h0.5v.5h-0.5zM8.5 11.5h1v.5h-1zM12 11.5h0.5v.5h-0.5zM8 12h0.5v.5h-0.5zM11 12h0.5v.5h-0.5zM16 12h0.5v.5h-0.5zM3 12.5h0.5v.5h-0.5zM6.5 12.5h1v.5h-1zM8 12.5h0.5v.5h-0.5zM11.5 12.5h0.5v.5h-0.5zM15 12.5h0.5v.5h-0.5zM18.5 12.5h0.5v.5h-0.5zM12.5 13.5h0.5v.5h-0.5zM13.5 14h0.5v.5h-0.5zM15.5 14.5h0.5v.5h-0.5zM11.5 15h0.5v.5h-0.5zM14 15h0.5v.5h-0.5zM14.5 15.5h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM12 17h0.5v.5h-0.5zM14.5 17h1v.5h-1zM13 18h0.5v.5h-0.5zM10.5 18.5h0.5v.5h-0.5zM12.5 19.5h0.5v.5h-0.5zM9.5 20h0.5v.5h-0.5zM12 20h0.5v.5h-0.5zM9 20.5h0.5v.5h-0.5zM10.5 20.5h0.5v.5h-0.5zM10.5 21.5h0.5v.5h-0.5zM13.5 21.5h0.5v.5h-0.5zM12 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "tofu": [
    {
      "d": "M20 5L21 5L21 6L22 6L22 19L21 19L21 20L3 20L3 19L2 19L2 17L3 17L3 18L19 18L19 17L20 17Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M3 5L20 5L20 7L5 7L5 8L4 8L4 14L2 14L2 6L3 6Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M3 5.5h1v.5h-1zM5 5.5h0.5v.5h-0.5zM2.5 6h1v.5h-1zM20 6h0.5v.5h-0.5zM12.5 6.5h0.5v.5h-0.5zM16.5 6.5h0.5v.5h-0.5zM5.5 7h0.5v.5h-0.5zM11.5 7h0.5v.5h-0.5zM21 7h0.5v.5h-0.5zM15.5 7.5h0.5v.5h-0.5zM3.5 8h0.5v.5h-0.5zM9 8h0.5v.5h-0.5zM15.5 8h1v.5h-1zM19 8h0.5v.5h-0.5zM2.5 8.5h0.5v.5h-0.5zM9.5 9h0.5v.5h-0.5zM11 9h0.5v.5h-0.5zM14 9h0.5v.5h-0.5zM15 9h0.5v.5h-0.5zM21 9h0.5v.5h-0.5zM6 9.5h0.5v.5h-0.5zM7 9.5h1.5v.5h-1.5zM13.5 9.5h0.5v.5h-0.5zM19.5 9.5h0.5v.5h-0.5zM12.5 10h0.5v.5h-0.5zM19 10h0.5v.5h-0.5zM4.5 10.5h0.5v.5h-0.5zM17 10.5h0.5v.5h-0.5zM18 10.5h1v.5h-1zM5.5 11h0.5v.5h-0.5zM8 11h0.5v.5h-0.5zM17.5 11h0.5v.5h-0.5zM13.5 11.5h0.5v.5h-0.5zM8.5 12h0.5v.5h-0.5zM11 12h0.5v.5h-0.5zM15.5 12h0.5v.5h-0.5zM17.5 12h0.5v.5h-0.5zM4 12.5h0.5v.5h-0.5zM14 12.5h0.5v.5h-0.5zM21 12.5h0.5v.5h-0.5zM2 13h0.5v.5h-0.5zM3 13h0.5v.5h-0.5zM8 13h0.5v.5h-0.5zM16.5 13h0.5v.5h-0.5zM3.5 13.5h0.5v.5h-0.5zM20.5 13.5h0.5v.5h-0.5zM3.5 14h0.5v.5h-0.5zM7 14h1v.5h-1zM9 14h0.5v.5h-0.5zM10 14h1v.5h-1zM14 14h0.5v.5h-0.5zM20.5 14h0.5v.5h-0.5zM12 14.5h0.5v.5h-0.5zM16 14.5h0.5v.5h-0.5zM20 14.5h0.5v.5h-0.5zM2.5 15h0.5v.5h-0.5zM8.5 15h0.5v.5h-0.5zM15 15h0.5v.5h-0.5zM18.5 15h0.5v.5h-0.5zM4 15.5h0.5v.5h-0.5zM7.5 15.5h0.5v.5h-0.5zM18 15.5h0.5v.5h-0.5zM10.5 16h1v.5h-1zM12.5 16h0.5v.5h-0.5zM18 16h0.5v.5h-0.5zM20.5 16h0.5v.5h-0.5zM9 16.5h1v.5h-1zM11.5 16.5h0.5v.5h-0.5zM17 16.5h0.5v.5h-0.5zM21 16.5h0.5v.5h-0.5zM2.5 17h0.5v.5h-0.5zM6 17h0.5v.5h-0.5zM15 17h1v.5h-1zM16.5 17h0.5v.5h-0.5zM19 17h0.5v.5h-0.5zM20 17h0.5v.5h-0.5zM13 17.5h0.5v.5h-0.5zM3.5 18h0.5v.5h-0.5zM11.5 18h0.5v.5h-0.5zM13.5 18h0.5v.5h-0.5zM15 18h0.5v.5h-0.5zM16.5 18h0.5v.5h-0.5zM17.5 18h0.5v.5h-0.5zM19.5 18h0.5v.5h-0.5zM2 18.5h0.5v.5h-0.5zM8 18.5h0.5v.5h-0.5zM10 18.5h0.5v.5h-0.5zM18 18.5h0.5v.5h-0.5zM14 19h0.5v.5h-0.5zM6.5 19.5h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M7 5h0.5v.5h-0.5zM9 5h1v.5h-1zM4.5 5.5h0.5v.5h-0.5zM18 5.5h0.5v.5h-0.5zM20 5.5h0.5v.5h-0.5zM20.5 6h0.5v.5h-0.5zM8 6.5h0.5v.5h-0.5zM10 6.5h0.5v.5h-0.5zM11 6.5h0.5v.5h-0.5zM12 6.5h0.5v.5h-0.5zM3.5 7h0.5v.5h-0.5zM13 7h0.5v.5h-0.5zM17 7h0.5v.5h-0.5zM9.5 7.5h0.5v.5h-0.5zM13.5 7.5h0.5v.5h-0.5zM6 8h0.5v.5h-0.5zM10.5 8h0.5v.5h-0.5zM17.5 8h0.5v.5h-0.5zM11.5 8.5h0.5v.5h-0.5zM15.5 8.5h0.5v.5h-0.5zM19.5 8.5h0.5v.5h-0.5zM21.5 8.5h0.5v.5h-0.5zM2 9h0.5v.5h-0.5zM4.5 9h0.5v.5h-0.5zM12 9h0.5v.5h-0.5zM13 9h0.5v.5h-0.5zM3.5 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM18 9.5h0.5v.5h-0.5zM20.5 10h1v.5h-1zM6.5 10.5h0.5v.5h-0.5zM8.5 10.5h0.5v.5h-0.5zM10 10.5h0.5v.5h-0.5zM11.5 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM2.5 11h1v.5h-1zM6.5 11h0.5v.5h-0.5zM13.5 11h0.5v.5h-0.5zM20 11h0.5v.5h-0.5zM21.5 11h0.5v.5h-0.5zM16 11.5h1v.5h-1zM10 12h0.5v.5h-0.5zM17 12h0.5v.5h-0.5zM2.5 12.5h0.5v.5h-0.5zM19 12.5h0.5v.5h-0.5zM6.5 13h0.5v.5h-0.5zM17 13h0.5v.5h-0.5zM19.5 13h0.5v.5h-0.5zM12.5 14h0.5v.5h-0.5zM20 14h0.5v.5h-0.5zM3 14.5h0.5v.5h-0.5zM10 14.5h0.5v.5h-0.5zM14 14.5h1v.5h-1zM18 14.5h0.5v.5h-0.5zM21.5 14.5h0.5v.5h-0.5zM3.5 15h0.5v.5h-0.5zM3 15.5h1v.5h-1zM10.5 15.5h0.5v.5h-0.5zM11.5 15.5h0.5v.5h-0.5zM20.5 15.5h0.5v.5h-0.5zM6.5 16h0.5v.5h-0.5zM16.5 16h0.5v.5h-0.5zM17.5 16h0.5v.5h-0.5zM5 16.5h0.5v.5h-0.5zM14.5 16.5h0.5v.5h-0.5zM17.5 16.5h0.5v.5h-0.5zM20 16.5h0.5v.5h-0.5zM4.5 17.5h0.5v.5h-0.5zM10 17.5h0.5v.5h-0.5zM7 18h0.5v.5h-0.5zM3 18.5h0.5v.5h-0.5zM5 18.5h0.5v.5h-0.5zM9 18.5h0.5v.5h-0.5zM11.5 18.5h0.5v.5h-0.5zM15 18.5h0.5v.5h-0.5zM3 19h0.5v.5h-0.5zM5 19h0.5v.5h-0.5zM10.5 19h0.5v.5h-0.5zM4.5 19.5h0.5v.5h-0.5zM11 19.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "bunny": [
    {
      "d": "M8 1L9 1L9 2L10 2L10 7L8 7ZM18 2L22 2L22 4L20 4L20 5L19 5L19 6L18 6L18 10L17 10L17 9L16 9L16 4L17 4L17 3L18 3ZM19 12L20 12L20 13L19 13ZM20 13L21 13L21 15L22 15L22 17L21 17L21 19L20 19L20 20L19 20L19 21L18 21L18 22L16 22L16 23L8 23L8 22L6 22L6 21L5 21L5 20L4 20L4 19L3 19L3 17L4 17L4 18L5 18L5 19L6 19L6 20L8 20L8 21L14 21L14 20L16 20L16 19L17 19L17 18L18 18L18 17L19 17L19 15L20 15ZM2 15L3 15L3 17L2 17Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M6 1L8 1L8 13L7 13L7 14L3 14L3 13L4 13L4 12L5 12L5 11L6 11ZM16 3L17 3L17 4L16 4ZM16 4L16 11L10 11L10 9L14 9L14 7L15 7L15 4ZM18 11L19 11L19 13L18 13ZM19 13L20 13L20 14L19 14Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M7 1h0.5v.5h-0.5zM8 1h0.5v.5h-0.5zM18.5 2h0.5v.5h-0.5zM21 2h0.5v.5h-0.5zM9 3h0.5v.5h-0.5zM17 3h0.5v.5h-0.5zM19 3h0.5v.5h-0.5zM17.5 4h0.5v.5h-0.5zM8.5 4.5h0.5v.5h-0.5zM16 4.5h0.5v.5h-0.5zM8.5 5.5h0.5v.5h-0.5zM17.5 5.5h0.5v.5h-0.5zM17.5 6h0.5v.5h-0.5zM6 6.5h0.5v.5h-0.5zM8 7h0.5v.5h-0.5zM9.5 7h0.5v.5h-0.5zM8 7.5h0.5v.5h-0.5zM6 8h1v.5h-1zM15.5 8h0.5v.5h-0.5zM6 8.5h0.5v.5h-0.5zM14 8.5h0.5v.5h-0.5zM17.5 8.5h0.5v.5h-0.5zM6 9h0.5v.5h-0.5zM8 9h0.5v.5h-0.5zM9.5 9.5h0.5v.5h-0.5zM7 10h0.5v.5h-0.5zM10.5 10h0.5v.5h-0.5zM13.5 10h0.5v.5h-0.5zM7.5 10.5h0.5v.5h-0.5zM11.5 10.5h0.5v.5h-0.5zM12.5 11h0.5v.5h-0.5zM16.5 11h1v.5h-1zM8.5 11.5h0.5v.5h-0.5zM9 12h0.5v.5h-0.5zM10.5 12h0.5v.5h-0.5zM15 12h0.5v.5h-0.5zM8 12.5h0.5v.5h-0.5zM11.5 12.5h0.5v.5h-0.5zM18.5 12.5h0.5v.5h-0.5zM7 13h0.5v.5h-0.5zM16 13h0.5v.5h-0.5zM18 13h0.5v.5h-0.5zM5 13.5h0.5v.5h-0.5zM17 13.5h0.5v.5h-0.5zM8 14h0.5v.5h-0.5zM17.5 14h0.5v.5h-0.5zM18.5 14h1v.5h-1zM6 14.5h0.5v.5h-0.5zM13 14.5h0.5v.5h-0.5zM15.5 14.5h0.5v.5h-0.5zM19 14.5h0.5v.5h-0.5zM4 15h0.5v.5h-0.5zM8 15h0.5v.5h-0.5zM10.5 15h0.5v.5h-0.5zM2.5 15.5h0.5v.5h-0.5zM3.5 15.5h0.5v.5h-0.5zM18.5 15.5h0.5v.5h-0.5zM3.5 16h0.5v.5h-0.5zM5.5 16h0.5v.5h-0.5zM13.5 16h1v.5h-1zM19 16h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM10 16.5h1v.5h-1zM3.5 17h0.5v.5h-0.5zM5.5 17h1v.5h-1zM3 17.5h0.5v.5h-0.5zM11.5 17.5h0.5v.5h-0.5zM19 17.5h0.5v.5h-0.5zM4.5 18h0.5v.5h-0.5zM5.5 18h0.5v.5h-0.5zM12.5 18h0.5v.5h-0.5zM15.5 18h0.5v.5h-0.5zM18 18h0.5v.5h-0.5zM4 18.5h0.5v.5h-0.5zM10.5 18.5h0.5v.5h-0.5zM17 18.5h0.5v.5h-0.5zM18 18.5h0.5v.5h-0.5zM5.5 19h0.5v.5h-0.5zM8 19h0.5v.5h-0.5zM15.5 19h0.5v.5h-0.5zM6.5 19.5h0.5v.5h-0.5zM10 19.5h0.5v.5h-0.5zM18.5 20h0.5v.5h-0.5zM8.5 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M18.5 2.5h0.5v.5h-0.5zM16.5 4h0.5v.5h-0.5zM6.5 4.5h0.5v.5h-0.5zM9.5 4.5h0.5v.5h-0.5zM19.5 4.5h0.5v.5h-0.5zM15 5h0.5v.5h-0.5zM18 5h1v.5h-1zM15.5 5.5h0.5v.5h-0.5zM7 6h0.5v.5h-0.5zM17 6h0.5v.5h-0.5zM9.5 6.5h0.5v.5h-0.5zM16.5 7h0.5v.5h-0.5zM6 7.5h0.5v.5h-0.5zM7 7.5h0.5v.5h-0.5zM14 7.5h0.5v.5h-0.5zM9 8.5h1v.5h-1zM8.5 9.5h0.5v.5h-0.5zM13.5 9.5h1v.5h-1zM10 10h0.5v.5h-0.5zM17.5 10h0.5v.5h-0.5zM6 10.5h0.5v.5h-0.5zM6.5 11h0.5v.5h-0.5zM6.5 11.5h0.5v.5h-0.5zM13 11.5h0.5v.5h-0.5zM8 12h0.5v.5h-0.5zM14 12.5h0.5v.5h-0.5zM4.5 13h0.5v.5h-0.5zM8 13h0.5v.5h-0.5zM14 13h0.5v.5h-0.5zM18.5 13h0.5v.5h-0.5zM3 13.5h0.5v.5h-0.5zM8 13.5h0.5v.5h-0.5zM15 13.5h0.5v.5h-0.5zM20.5 13.5h0.5v.5h-0.5zM3 14h0.5v.5h-0.5zM16.5 14h0.5v.5h-0.5zM3.5 14.5h0.5v.5h-0.5zM6.5 14.5h0.5v.5h-0.5zM8.5 14.5h0.5v.5h-0.5zM9 15h1v.5h-1zM15 15h1.5v.5h-1.5zM20 15h0.5v.5h-0.5zM21 15h0.5v.5h-0.5zM5 15.5h0.5v.5h-0.5zM6 15.5h1v.5h-1zM8 15.5h0.5v.5h-0.5zM12 15.5h0.5v.5h-0.5zM21.5 15.5h0.5v.5h-0.5zM7.5 16h0.5v.5h-0.5zM8.5 16h0.5v.5h-0.5zM11 16h0.5v.5h-0.5zM17 16h0.5v.5h-0.5zM2.5 16.5h0.5v.5h-0.5zM6.5 16.5h0.5v.5h-0.5zM8 16.5h0.5v.5h-0.5zM13 16.5h1v.5h-1zM20.5 16.5h0.5v.5h-0.5zM4.5 17h0.5v.5h-0.5zM6.5 17h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM13.5 17h0.5v.5h-0.5zM19 17h0.5v.5h-0.5zM10 17.5h0.5v.5h-0.5zM5 18h0.5v.5h-0.5zM11 18h0.5v.5h-0.5zM7 18.5h0.5v.5h-0.5zM9.5 18.5h0.5v.5h-0.5zM20 18.5h0.5v.5h-0.5zM7.5 19h0.5v.5h-0.5zM9 20h0.5v.5h-0.5zM10.5 20h0.5v.5h-0.5zM12.5 20h0.5v.5h-0.5zM17 20h0.5v.5h-0.5zM7 20.5h0.5v.5h-0.5zM15.5 20.5h0.5v.5h-0.5zM9 22.5h0.5v.5h-0.5zM14.5 22.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "fish": [
    {
      "d": "M11 3L12 3L12 4L11 4ZM22 6L23 6L23 18L22 18L22 17L21 17L21 16L20 16L20 15L19 15L19 14L18 14L18 15L17 15L17 16L16 16L16 17L15 17L15 18L11 18L11 19L9 19L9 18L5 18L5 17L4 17L4 16L3 16L3 15L2 15L2 13L3 13L3 14L4 14L4 15L5 15L5 16L13 16L13 15L14 15L14 14L15 14L15 13L16 13L16 12L17 12L17 13L18 13L18 12L19 12L19 13L20 13L20 14L21 14L21 7L22 7ZM1 11L2 11L2 13L1 13Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M10 3L11 3L11 4L12 4L12 5L13 5L13 6L15 6L15 7L16 7L16 8L17 8L17 9L18 9L18 10L19 10L19 9L20 9L20 8L21 8L21 12L20 12L20 11L19 11L19 12L18 12L18 11L17 11L17 10L16 10L16 9L15 9L15 8L13 8L13 7L12 7L12 6L11 6L11 7L10 7L10 8L7 8L7 9L6 9L6 10L5 10L5 11L4 11L4 13L2 13L2 9L3 9L3 8L4 8L4 7L5 7L5 6L8 6L8 5L9 5L9 4L10 4Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M11 3h0.5v.5h-0.5zM10 4h0.5v.5h-0.5zM8.5 5h0.5v.5h-0.5zM8.5 5.5h0.5v.5h-0.5zM9.5 5.5h0.5v.5h-0.5zM12.5 5.5h0.5v.5h-0.5zM9 6h0.5v.5h-0.5zM10.5 6h0.5v.5h-0.5zM14.5 6h0.5v.5h-0.5zM10.5 6.5h0.5v.5h-0.5zM7.5 7h0.5v.5h-0.5zM11.5 7h0.5v.5h-0.5zM12.5 7h1v.5h-1zM15.5 7h0.5v.5h-0.5zM14 7.5h0.5v.5h-0.5zM22 7.5h0.5v.5h-0.5zM4.5 8h0.5v.5h-0.5zM11 8h1v.5h-1zM21.5 8h0.5v.5h-0.5zM8 8.5h0.5v.5h-0.5zM9 8.5h0.5v.5h-0.5zM14 8.5h0.5v.5h-0.5zM9 9h0.5v.5h-0.5zM12 9h1v.5h-1zM20.5 9h0.5v.5h-0.5zM21.5 9h0.5v.5h-0.5zM4 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM21.5 9.5h0.5v.5h-0.5zM2.5 10h1v.5h-1zM8 10h0.5v.5h-0.5zM9 10h0.5v.5h-0.5zM20 10h0.5v.5h-0.5zM5.5 10.5h0.5v.5h-0.5zM9 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM17.5 10.5h0.5v.5h-0.5zM1.5 11h0.5v.5h-0.5zM4 11h1v.5h-1zM13.5 11h0.5v.5h-0.5zM17.5 11h0.5v.5h-0.5zM1.5 11.5h0.5v.5h-0.5zM9.5 11.5h0.5v.5h-0.5zM15.5 11.5h0.5v.5h-0.5zM22.5 11.5h0.5v.5h-0.5zM6 12h0.5v.5h-0.5zM21.5 12h0.5v.5h-0.5zM1 12.5h0.5v.5h-0.5zM12 12.5h0.5v.5h-0.5zM4.5 13h0.5v.5h-0.5zM7.5 13h0.5v.5h-0.5zM20.5 13h0.5v.5h-0.5zM13 13.5h0.5v.5h-0.5zM19.5 13.5h0.5v.5h-0.5zM21.5 13.5h0.5v.5h-0.5zM4 14h0.5v.5h-0.5zM6 14h0.5v.5h-0.5zM8 14h0.5v.5h-0.5zM10 14h0.5v.5h-0.5zM21.5 14h0.5v.5h-0.5zM10.5 14.5h0.5v.5h-0.5zM12.5 14.5h0.5v.5h-0.5zM19 14.5h0.5v.5h-0.5zM15.5 15h0.5v.5h-0.5zM16.5 15h0.5v.5h-0.5zM21 15h0.5v.5h-0.5zM7.5 15.5h0.5v.5h-0.5zM11 15.5h0.5v.5h-0.5zM5.5 16h0.5v.5h-0.5zM21 16.5h0.5v.5h-0.5zM5 17.5h0.5v.5h-0.5zM6.5 17.5h0.5v.5h-0.5zM10 17.5h0.5v.5h-0.5zM9 18h1.5v.5h-1.5zM9.5 18.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M11.5 4.5h0.5v.5h-0.5zM10 5.5h0.5v.5h-0.5zM13 6.5h0.5v.5h-0.5zM8 7h0.5v.5h-0.5zM13 7.5h0.5v.5h-0.5zM15.5 7.5h0.5v.5h-0.5zM21 7.5h0.5v.5h-0.5zM12.5 8h1v.5h-1zM14 8h0.5v.5h-0.5zM21 8h0.5v.5h-0.5zM11 8.5h0.5v.5h-0.5zM15.5 8.5h0.5v.5h-0.5zM7 9h0.5v.5h-0.5zM9.5 9h0.5v.5h-0.5zM11 9h0.5v.5h-0.5zM14 9h0.5v.5h-0.5zM16 9.5h1v.5h-1zM4.5 10h0.5v.5h-0.5zM14 10h0.5v.5h-0.5zM19 10h0.5v.5h-0.5zM12.5 10.5h0.5v.5h-0.5zM15.5 10.5h0.5v.5h-0.5zM22 11h0.5v.5h-0.5zM2 11.5h1v.5h-1zM4 11.5h0.5v.5h-0.5zM6 11.5h0.5v.5h-0.5zM12 11.5h0.5v.5h-0.5zM14.5 11.5h0.5v.5h-0.5zM20.5 11.5h0.5v.5h-0.5zM8 12h0.5v.5h-0.5zM14.5 12h0.5v.5h-0.5zM16.5 12h0.5v.5h-0.5zM1.5 12.5h0.5v.5h-0.5zM2.5 12.5h1v.5h-1zM4 12.5h0.5v.5h-0.5zM19 12.5h0.5v.5h-0.5zM2.5 13h0.5v.5h-0.5zM15.5 13h0.5v.5h-0.5zM3 13.5h0.5v.5h-0.5zM4.5 13.5h0.5v.5h-0.5zM7 13.5h0.5v.5h-0.5zM22 13.5h0.5v.5h-0.5zM3 14h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM9 14h0.5v.5h-0.5zM12 14h0.5v.5h-0.5zM15.5 14h1v.5h-1zM6 14.5h0.5v.5h-0.5zM8.5 14.5h0.5v.5h-0.5zM10.5 15.5h0.5v.5h-0.5zM14 15.5h0.5v.5h-0.5zM20 15.5h0.5v.5h-0.5zM10.5 16h0.5v.5h-0.5zM22.5 16h0.5v.5h-0.5zM9 16.5h0.5v.5h-0.5zM7.5 17h0.5v.5h-0.5zM12.5 17h1v.5h-1zM9 17.5h0.5v.5h-0.5zM10.5 17.5h0.5v.5h-0.5zM11.5 17.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "octo": [
    {
      "d": "M19 5L20 5L20 6L21 6L21 18L22 18L22 21L23 21L23 22L19 22L19 20L21 20L21 19L20 19L20 16L19 16ZM4 15L8 15L8 17L6 17L6 19L5 19L5 22L1 22L1 21L2 21L2 20L3 20L3 17L4 17ZM14 15L18 15L18 17L16 17L16 22L15 22L15 23L13 23L13 20L14 20ZM9 16L13 16L13 18L11 18L11 23L9 23L9 22L8 22L8 20L9 20ZM18 17L19 17L19 19L18 19Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M8 2L16 2L16 3L18 3L18 4L19 4L19 6L18 6L18 5L16 5L16 4L10 4L10 5L8 5L8 6L7 6L7 7L6 7L6 8L5 8L5 14L3 14L3 6L4 6L4 5L5 5L5 4L6 4L6 3L8 3Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M9.5 2.5h0.5v.5h-0.5zM13.5 2.5h0.5v.5h-0.5zM12 3h0.5v.5h-0.5zM17 3h1v.5h-1zM9.5 3.5h0.5v.5h-0.5zM17 4.5h0.5v.5h-0.5zM18.5 4.5h0.5v.5h-0.5zM5 5h0.5v.5h-0.5zM11 5h0.5v.5h-0.5zM4 5.5h0.5v.5h-0.5zM8 5.5h0.5v.5h-0.5zM4 6h0.5v.5h-0.5zM9 6h0.5v.5h-0.5zM10 6h0.5v.5h-0.5zM11.5 6h0.5v.5h-0.5zM15.5 6h0.5v.5h-0.5zM20 6h0.5v.5h-0.5zM4 6.5h0.5v.5h-0.5zM17 6.5h0.5v.5h-0.5zM7 7h0.5v.5h-0.5zM9.5 7h0.5v.5h-0.5zM15.5 7h1v.5h-1zM7 7.5h0.5v.5h-0.5zM12 7.5h0.5v.5h-0.5zM16.5 7.5h0.5v.5h-0.5zM6 8h0.5v.5h-0.5zM17.5 8h0.5v.5h-0.5zM5.5 8.5h0.5v.5h-0.5zM11 8.5h0.5v.5h-0.5zM13 8.5h0.5v.5h-0.5zM9.5 9h0.5v.5h-0.5zM13 9h0.5v.5h-0.5zM19.5 9h0.5v.5h-0.5zM5.5 9.5h0.5v.5h-0.5zM3 10h0.5v.5h-0.5zM13 10h0.5v.5h-0.5zM16.5 10h0.5v.5h-0.5zM20 10h0.5v.5h-0.5zM3 10.5h0.5v.5h-0.5zM4.5 10.5h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM5 11.5h0.5v.5h-0.5zM6.5 11.5h0.5v.5h-0.5zM8 11.5h0.5v.5h-0.5zM10.5 11.5h0.5v.5h-0.5zM13.5 11.5h0.5v.5h-0.5zM14.5 11.5h0.5v.5h-0.5zM3 12h0.5v.5h-0.5zM5 12h0.5v.5h-0.5zM11.5 12h0.5v.5h-0.5zM9 12.5h1v.5h-1zM12.5 13h1v.5h-1zM14 13h0.5v.5h-0.5zM10.5 13.5h0.5v.5h-0.5zM15.5 13.5h0.5v.5h-0.5zM18.5 13.5h0.5v.5h-0.5zM5 14h0.5v.5h-0.5zM6 14h0.5v.5h-0.5zM15.5 14h0.5v.5h-0.5zM5.5 14.5h1v.5h-1zM8 14.5h0.5v.5h-0.5zM12 14.5h0.5v.5h-0.5zM13 14.5h0.5v.5h-0.5zM14 14.5h0.5v.5h-0.5zM8 15h0.5v.5h-0.5zM10 15h0.5v.5h-0.5zM17.5 15h0.5v.5h-0.5zM4 15.5h0.5v.5h-0.5zM6.5 15.5h0.5v.5h-0.5zM20 15.5h0.5v.5h-0.5zM4.5 16h0.5v.5h-0.5zM19.5 16h0.5v.5h-0.5zM4.5 16.5h0.5v.5h-0.5zM10.5 16.5h0.5v.5h-0.5zM16 16.5h0.5v.5h-0.5zM19.5 16.5h0.5v.5h-0.5zM9.5 17h0.5v.5h-0.5zM10.5 17h0.5v.5h-0.5zM8.5 17.5h0.5v.5h-0.5zM10.5 17.5h0.5v.5h-0.5zM14 17.5h0.5v.5h-0.5zM10 18h0.5v.5h-0.5zM2.5 18.5h0.5v.5h-0.5zM14.5 18.5h0.5v.5h-0.5zM21 18.5h0.5v.5h-0.5zM4.5 19h0.5v.5h-0.5zM2 19.5h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5zM13.5 19.5h0.5v.5h-0.5zM20 19.5h0.5v.5h-0.5zM3.5 20h0.5v.5h-0.5zM15.5 20h0.5v.5h-0.5zM20.5 20h0.5v.5h-0.5zM20 20.5h0.5v.5h-0.5zM10.5 21h0.5v.5h-0.5zM19.5 21h0.5v.5h-0.5zM21.5 21.5h0.5v.5h-0.5zM13 22h0.5v.5h-0.5zM14 22h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M13 2h0.5v.5h-0.5zM15.5 2.5h0.5v.5h-0.5zM7.5 3.5h0.5v.5h-0.5zM11 3.5h0.5v.5h-0.5zM12.5 3.5h0.5v.5h-0.5zM12.5 4h0.5v.5h-0.5zM13.5 4h0.5v.5h-0.5zM18 4h0.5v.5h-0.5zM5 4.5h0.5v.5h-0.5zM6 4.5h0.5v.5h-0.5zM9 4.5h0.5v.5h-0.5zM10 4.5h0.5v.5h-0.5zM10.5 5h0.5v.5h-0.5zM4.5 5.5h0.5v.5h-0.5zM10 5.5h0.5v.5h-0.5zM6.5 6h0.5v.5h-0.5zM12.5 6h1v.5h-1zM14 6h0.5v.5h-0.5zM15 6h0.5v.5h-0.5zM4.5 6.5h0.5v.5h-0.5zM13 7h0.5v.5h-0.5zM20 7h0.5v.5h-0.5zM4.5 7.5h0.5v.5h-0.5zM8 7.5h0.5v.5h-0.5zM11.5 7.5h0.5v.5h-0.5zM19 7.5h0.5v.5h-0.5zM4.5 8h0.5v.5h-0.5zM8 8h1v.5h-1zM18.5 8h0.5v.5h-0.5zM4.5 8.5h0.5v.5h-0.5zM12.5 8.5h0.5v.5h-0.5zM15.5 8.5h0.5v.5h-0.5zM17 8.5h0.5v.5h-0.5zM7 9h0.5v.5h-0.5zM11.5 9h0.5v.5h-0.5zM18 9h0.5v.5h-0.5zM3 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM20 9.5h0.5v.5h-0.5zM7.5 10.5h0.5v.5h-0.5zM8.5 10.5h0.5v.5h-0.5zM10.5 10.5h0.5v.5h-0.5zM14 10.5h1v.5h-1zM16 10.5h0.5v.5h-0.5zM17.5 10.5h0.5v.5h-0.5zM7.5 11h0.5v.5h-0.5zM11 11h0.5v.5h-0.5zM14.5 11h0.5v.5h-0.5zM16 11.5h0.5v.5h-0.5zM6.5 12h0.5v.5h-0.5zM10.5 12h0.5v.5h-0.5zM18.5 12h0.5v.5h-0.5zM3 12.5h0.5v.5h-0.5zM4.5 12.5h0.5v.5h-0.5zM6 12.5h0.5v.5h-0.5zM14 12.5h0.5v.5h-0.5zM15 12.5h0.5v.5h-0.5zM18 12.5h0.5v.5h-0.5zM3.5 13h0.5v.5h-0.5zM4.5 13h0.5v.5h-0.5zM6 13h1v.5h-1zM17 13h0.5v.5h-0.5zM3 13.5h0.5v.5h-0.5zM7 13.5h0.5v.5h-0.5zM12.5 13.5h0.5v.5h-0.5zM19 13.5h1v.5h-1zM4 14h0.5v.5h-0.5zM9.5 14h0.5v.5h-0.5zM15 14h0.5v.5h-0.5zM19 14h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM10.5 14.5h0.5v.5h-0.5zM15.5 14.5h0.5v.5h-0.5zM20.5 14.5h0.5v.5h-0.5zM3 15h1v.5h-1zM7 15h0.5v.5h-0.5zM10.5 15h0.5v.5h-0.5zM15 15h0.5v.5h-0.5zM16.5 15h0.5v.5h-0.5zM10 15.5h0.5v.5h-0.5zM11 15.5h0.5v.5h-0.5zM12.5 15.5h0.5v.5h-0.5zM13.5 15.5h0.5v.5h-0.5zM16 15.5h0.5v.5h-0.5zM11 16h0.5v.5h-0.5zM16 16h0.5v.5h-0.5zM7 16.5h0.5v.5h-0.5zM11.5 17h1v.5h-1zM3 17.5h0.5v.5h-0.5zM5 17.5h0.5v.5h-0.5zM12.5 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM20.5 18.5h0.5v.5h-0.5zM21 19h0.5v.5h-0.5zM3.5 19.5h1v.5h-1zM9 19.5h0.5v.5h-0.5zM2 20h0.5v.5h-0.5zM3 20h0.5v.5h-0.5zM14.5 20h0.5v.5h-0.5zM13.5 20.5h0.5v.5h-0.5zM19 20.5h1v.5h-1zM21 20.5h0.5v.5h-0.5zM14.5 21.5h0.5v.5h-0.5zM9.5 22.5h1v.5h-1z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "crab": [
    {
      "d": "M2 3L3 3L3 4L2 4ZM4 3L5 3L5 4L4 4ZM19 3L20 3L20 4L19 4ZM21 3L22 3L22 4L23 4L23 8L21 8L21 9L20 9L20 11L19 11L19 13L18 13L18 7L19 7L19 6L21 6ZM5 5L7 5L7 7L6 7L6 9L5 9L5 11L4 11L4 9L3 9L3 8L1 8L1 6L3 6L3 7L4 7L4 6L5 6ZM17 5L18 5L18 7L17 7ZM19 13L20 13L20 15L21 15L21 16L20 16L20 18L21 18L21 20L22 20L22 21L20 21L20 19L18 19L18 21L19 21L19 22L17 22L17 19L16 19L16 20L8 20L8 19L7 19L7 22L5 22L5 21L6 21L6 19L4 19L4 21L2 21L2 20L3 20L3 18L4 18L4 17L6 17L6 18L7 18L7 17L8 17L8 18L14 18L14 17L15 17L15 18L16 18L16 17L19 17L19 16L18 16L18 14L19 14ZM3 15L4 15L4 16L3 16Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M3 3L4 3L4 6L1 6L1 4L3 4ZM20 3L21 3L21 6L20 6ZM18 5L19 5L19 7L18 7ZM5 11L18 11L18 13L7 13L7 14L4 14L4 13L5 13Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M2 3h0.5v.5h-0.5zM19.5 3h0.5v.5h-0.5zM22 4h0.5v.5h-0.5zM20 4.5h0.5v.5h-0.5zM5.5 5h0.5v.5h-0.5zM22 5h0.5v.5h-0.5zM17.5 5.5h0.5v.5h-0.5zM2 6h1v.5h-1zM6 6h0.5v.5h-0.5zM4 6.5h0.5v.5h-0.5zM4.5 7h1v.5h-1zM2.5 7.5h1.5v.5h-1.5zM18 7.5h0.5v.5h-0.5zM18.5 9h1v.5h-1zM4.5 10h0.5v.5h-0.5zM4.5 10.5h1v.5h-1zM9 11h0.5v.5h-0.5zM15.5 11h0.5v.5h-0.5zM13.5 11.5h0.5v.5h-0.5zM15 11.5h0.5v.5h-0.5zM18 11.5h0.5v.5h-0.5zM13 12h0.5v.5h-0.5zM11 12.5h0.5v.5h-0.5zM12.5 12.5h1v.5h-1zM4.5 13h0.5v.5h-0.5zM13 13h0.5v.5h-0.5zM5 13.5h0.5v.5h-0.5zM8 13.5h0.5v.5h-0.5zM9 13.5h0.5v.5h-0.5zM11 13.5h0.5v.5h-0.5zM18 13.5h0.5v.5h-0.5zM8 14h0.5v.5h-0.5zM4.5 14.5h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM11.5 14.5h0.5v.5h-0.5zM14.5 14.5h0.5v.5h-0.5zM11 15h0.5v.5h-0.5zM16.5 15h0.5v.5h-0.5zM17.5 15h0.5v.5h-0.5zM20 15h0.5v.5h-0.5zM4 15.5h0.5v.5h-0.5zM11.5 15.5h0.5v.5h-0.5zM14 16h0.5v.5h-0.5zM6.5 16.5h0.5v.5h-0.5zM13 16.5h0.5v.5h-0.5zM14.5 16.5h0.5v.5h-0.5zM19.5 16.5h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM12.5 17h0.5v.5h-0.5zM19.5 17.5h0.5v.5h-0.5zM5.5 18h0.5v.5h-0.5zM8.5 18h0.5v.5h-0.5zM19 18h0.5v.5h-0.5zM3.5 18.5h0.5v.5h-0.5zM6 18.5h0.5v.5h-0.5zM13.5 18.5h0.5v.5h-0.5zM9.5 19h0.5v.5h-0.5zM10.5 19h0.5v.5h-0.5zM3 20h0.5v.5h-0.5zM17 20h0.5v.5h-0.5zM18 21h0.5v.5h-0.5zM5 21.5h0.5v.5h-0.5zM17.5 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M2.5 3.5h1.5v.5h-1.5zM21.5 4h0.5v.5h-0.5zM20.5 4.5h0.5v.5h-0.5zM22.5 4.5h0.5v.5h-0.5zM3.5 5h0.5v.5h-0.5zM20.5 5.5h0.5v.5h-0.5zM4.5 6.5h0.5v.5h-0.5zM6.5 6.5h0.5v.5h-0.5zM17.5 6.5h0.5v.5h-0.5zM22 6.5h0.5v.5h-0.5zM19.5 7.5h0.5v.5h-0.5zM20.5 8h0.5v.5h-0.5zM18.5 10h0.5v.5h-0.5zM19.5 10h0.5v.5h-0.5zM11 12h0.5v.5h-0.5zM14 12h1v.5h-1zM16 12h0.5v.5h-0.5zM17 12h0.5v.5h-0.5zM9.5 13h0.5v.5h-0.5zM11.5 13h0.5v.5h-0.5zM7 13.5h0.5v.5h-0.5zM14.5 13.5h0.5v.5h-0.5zM6.5 14h0.5v.5h-0.5zM10.5 14h0.5v.5h-0.5zM12.5 14h0.5v.5h-0.5zM15 14h0.5v.5h-0.5zM16 14h0.5v.5h-0.5zM19 14h0.5v.5h-0.5zM6.5 14.5h0.5v.5h-0.5zM8 14.5h0.5v.5h-0.5zM12 14.5h0.5v.5h-0.5zM15.5 14.5h1v.5h-1zM6.5 15h0.5v.5h-0.5zM11.5 15h0.5v.5h-0.5zM4.5 15.5h0.5v.5h-0.5zM5.5 15.5h0.5v.5h-0.5zM7.5 15.5h0.5v.5h-0.5zM9.5 15.5h0.5v.5h-0.5zM4.5 16h0.5v.5h-0.5zM5.5 16h0.5v.5h-0.5zM7 16h0.5v.5h-0.5zM8 16.5h0.5v.5h-0.5zM11 16.5h0.5v.5h-0.5zM5.5 17h0.5v.5h-0.5zM15 17h0.5v.5h-0.5zM6.5 17.5h0.5v.5h-0.5zM19 17.5h0.5v.5h-0.5zM16.5 18h0.5v.5h-0.5zM20 18h0.5v.5h-0.5zM5 18.5h0.5v.5h-0.5zM8 19h0.5v.5h-0.5zM3 19.5h0.5v.5h-0.5zM6.5 19.5h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5zM3.5 20.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "bat": [
    {
      "d": "M8 3L9 3L9 4L8 4ZM15 3L16 3L16 7L15 7L15 6L14 6L14 5L15 5ZM22 6L23 6L23 14L22 14L22 13L21 13L21 14L20 14L20 16L16 16L16 17L15 17L15 18L9 18L9 17L8 17L8 16L4 16L4 14L8 14L8 15L9 15L9 16L13 16L13 15L14 15L14 14L18 14L18 12L19 12L19 11L20 11L20 12L21 12L21 7L22 7ZM2 11L3 11L3 12L4 12L4 14L3 14L3 13L2 13L2 14L1 14L1 12L2 12Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M8 4L9 4L9 5L10 5L10 6L15 6L15 7L16 7L16 8L10 8L10 10L9 10L9 11L8 11L8 10L7 10L7 11L6 11L6 10L4 10L4 9L3 9L3 11L2 11L2 12L1 12L1 6L2 6L2 7L4 7L4 8L6 8L6 9L7 9L7 8L8 8ZM16 8L17 8L17 9L18 9L18 8L20 8L20 7L21 7L21 10L20 10L20 11L19 11L19 10L18 10L18 11L17 11L17 10L16 10Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M9 5h0.5v.5h-0.5zM10.5 6h0.5v.5h-0.5zM8.5 6.5h1v.5h-1zM12 6.5h0.5v.5h-0.5zM10 7h1v.5h-1zM15.5 7h0.5v.5h-0.5zM22 7h0.5v.5h-0.5zM2.5 7.5h0.5v.5h-0.5zM3.5 8h0.5v.5h-0.5zM5 8h0.5v.5h-0.5zM7.5 8h0.5v.5h-0.5zM20 8h0.5v.5h-0.5zM5 8.5h0.5v.5h-0.5zM12.5 8.5h0.5v.5h-0.5zM15 8.5h0.5v.5h-0.5zM18.5 8.5h0.5v.5h-0.5zM20.5 8.5h1v.5h-1zM1 9h0.5v.5h-0.5zM8.5 9h0.5v.5h-0.5zM17.5 9h0.5v.5h-0.5zM19.5 9h0.5v.5h-0.5zM7 9.5h1v.5h-1zM10.5 9.5h0.5v.5h-0.5zM14.5 9.5h0.5v.5h-0.5zM15.5 9.5h0.5v.5h-0.5zM20.5 9.5h0.5v.5h-0.5zM3.5 10h0.5v.5h-0.5zM14 10h0.5v.5h-0.5zM15.5 10h0.5v.5h-0.5zM2.5 10.5h0.5v.5h-0.5zM8 10.5h0.5v.5h-0.5zM19.5 10.5h0.5v.5h-0.5zM8 11h0.5v.5h-0.5zM10 11h0.5v.5h-0.5zM11.5 11h0.5v.5h-0.5zM16 11h0.5v.5h-0.5zM18.5 11h1v.5h-1zM8 11.5h0.5v.5h-0.5zM6.5 12h0.5v.5h-0.5zM13 12.5h0.5v.5h-0.5zM17.5 12.5h1v.5h-1zM21.5 12.5h0.5v.5h-0.5zM11.5 13h0.5v.5h-0.5zM12.5 13h0.5v.5h-0.5zM15 13h0.5v.5h-0.5zM17.5 13h0.5v.5h-0.5zM19 13h0.5v.5h-0.5zM6 13.5h0.5v.5h-0.5zM17.5 13.5h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM11.5 14h1v.5h-1zM13 14h0.5v.5h-0.5zM19 14h0.5v.5h-0.5zM11 14.5h0.5v.5h-0.5zM4.5 15h0.5v.5h-0.5zM7.5 15h0.5v.5h-0.5zM18.5 15h0.5v.5h-0.5zM15 15.5h0.5v.5h-0.5zM13 16.5h0.5v.5h-0.5zM15.5 16.5h0.5v.5h-0.5zM12.5 17.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M15 3.5h0.5v.5h-0.5zM8.5 5.5h0.5v.5h-0.5zM22.5 6h0.5v.5h-0.5zM8 6.5h0.5v.5h-0.5zM14 6.5h0.5v.5h-0.5zM20 7h0.5v.5h-0.5zM3 7.5h0.5v.5h-0.5zM21 7.5h0.5v.5h-0.5zM1.5 8h0.5v.5h-0.5zM19 8h0.5v.5h-0.5zM22.5 8h0.5v.5h-0.5zM3 8.5h0.5v.5h-0.5zM14.5 8.5h0.5v.5h-0.5zM7 9h0.5v.5h-0.5zM10 9h0.5v.5h-0.5zM16 9h0.5v.5h-0.5zM6.5 9.5h0.5v.5h-0.5zM10 9.5h0.5v.5h-0.5zM11.5 9.5h0.5v.5h-0.5zM18 9.5h0.5v.5h-0.5zM4.5 10.5h0.5v.5h-0.5zM15.5 10.5h0.5v.5h-0.5zM19 10.5h0.5v.5h-0.5zM6 11h0.5v.5h-0.5zM9.5 11h0.5v.5h-0.5zM11 11h0.5v.5h-0.5zM11 11.5h0.5v.5h-0.5zM19 11.5h0.5v.5h-0.5zM20.5 11.5h0.5v.5h-0.5zM3.5 12h0.5v.5h-0.5zM4.5 12h0.5v.5h-0.5zM7.5 12h0.5v.5h-0.5zM20 12h0.5v.5h-0.5zM20.5 12.5h0.5v.5h-0.5zM4 13h0.5v.5h-0.5zM14 13h1v.5h-1zM15.5 13h0.5v.5h-0.5zM4 13.5h0.5v.5h-0.5zM14.5 13.5h0.5v.5h-0.5zM5.5 14.5h1v.5h-1zM15.5 14.5h0.5v.5h-0.5zM6 15h0.5v.5h-0.5zM10 15h0.5v.5h-0.5zM12 15h0.5v.5h-0.5zM14.5 15h0.5v.5h-0.5zM9 16h0.5v.5h-0.5zM10.5 16h0.5v.5h-0.5zM14.5 16h0.5v.5h-0.5zM13.5 17h0.5v.5h-0.5zM12 17.5h0.5v.5h-0.5zM13.5 17.5h1v.5h-1z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "cactus": [
    {
      "d": "M14 3L15 3L15 4L16 4L16 12L14 12ZM4 6L5 6L5 7L6 7L6 9L4 9ZM20 10L21 10L21 11L22 11L22 16L21 16L21 17L16 17L16 21L15 21L15 22L9 22L9 21L8 21L8 19L9 19L9 20L13 20L13 19L14 19L14 15L19 15L19 14L20 14ZM2 11L3 11L3 12L8 12L8 14L3 14L3 13L2 13Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M9 3L14 3L14 5L11 5L11 6L10 6L10 13L8 13L8 12L6 12L6 11L8 11L8 4L9 4ZM3 7L4 7L4 9L5 9L5 10L4 10L4 12L3 12L3 11L2 11L2 8L3 8ZM19 9L20 9L20 14L18 14L18 10L19 10Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M13 3.5h1v.5h-1zM8.5 4h0.5v.5h-0.5zM10.5 4.5h0.5v.5h-0.5zM9.5 5h0.5v.5h-0.5zM14 5h0.5v.5h-0.5zM11.5 5.5h0.5v.5h-0.5zM15.5 5.5h0.5v.5h-0.5zM4.5 6h0.5v.5h-0.5zM8 6h0.5v.5h-0.5zM9 6h0.5v.5h-0.5zM15.5 6.5h0.5v.5h-0.5zM5.5 7h0.5v.5h-0.5zM8 7h1v.5h-1zM8 7.5h0.5v.5h-0.5zM13 7.5h0.5v.5h-0.5zM10 8h1v.5h-1zM15.5 8h0.5v.5h-0.5zM2 8.5h0.5v.5h-0.5zM4 9h0.5v.5h-0.5zM15 9h0.5v.5h-0.5zM8.5 9.5h0.5v.5h-0.5zM19.5 9.5h0.5v.5h-0.5zM19 10h1v.5h-1zM4.5 10.5h0.5v.5h-0.5zM15.5 10.5h0.5v.5h-0.5zM18 10.5h0.5v.5h-0.5zM6 11h0.5v.5h-0.5zM8 11h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM13 11h0.5v.5h-0.5zM2 11.5h0.5v.5h-0.5zM5.5 11.5h0.5v.5h-0.5zM7.5 11.5h0.5v.5h-0.5zM15 12h0.5v.5h-0.5zM3 12.5h0.5v.5h-0.5zM4 12.5h0.5v.5h-0.5zM5 12.5h0.5v.5h-0.5zM6 12.5h1v.5h-1zM8 12.5h0.5v.5h-0.5zM15 12.5h0.5v.5h-0.5zM7 13h0.5v.5h-0.5zM10 13h0.5v.5h-0.5zM21 13h0.5v.5h-0.5zM5.5 13.5h0.5v.5h-0.5zM7 13.5h0.5v.5h-0.5zM11.5 13.5h0.5v.5h-0.5zM18.5 13.5h0.5v.5h-0.5zM20 13.5h0.5v.5h-0.5zM21.5 13.5h0.5v.5h-0.5zM11 14h0.5v.5h-0.5zM12 14h0.5v.5h-0.5zM20 14h0.5v.5h-0.5zM9 14.5h0.5v.5h-0.5zM14.5 14.5h0.5v.5h-0.5zM9 15h0.5v.5h-0.5zM12 15h0.5v.5h-0.5zM10.5 15.5h0.5v.5h-0.5zM14 16.5h0.5v.5h-0.5zM9.5 17h0.5v.5h-0.5zM12 17h0.5v.5h-0.5zM15 17h0.5v.5h-0.5zM9 18h0.5v.5h-0.5zM10.5 18.5h0.5v.5h-0.5zM13 19h0.5v.5h-0.5zM14.5 19h0.5v.5h-0.5zM11 19.5h0.5v.5h-0.5zM15.5 19.5h0.5v.5h-0.5zM12 20h0.5v.5h-0.5zM14 20h0.5v.5h-0.5zM9 21h0.5v.5h-0.5zM13.5 21h0.5v.5h-0.5zM14 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M10.5 3h0.5v.5h-0.5zM9.5 3.5h0.5v.5h-0.5zM9.5 4h0.5v.5h-0.5zM15.5 4h0.5v.5h-0.5zM8.5 4.5h0.5v.5h-0.5zM13.5 4.5h0.5v.5h-0.5zM15.5 4.5h0.5v.5h-0.5zM15 5h0.5v.5h-0.5zM11 5.5h0.5v.5h-0.5zM12.5 5.5h0.5v.5h-0.5zM13 6h0.5v.5h-0.5zM3 7h0.5v.5h-0.5zM4.5 7h0.5v.5h-0.5zM11.5 7h0.5v.5h-0.5zM3 7.5h0.5v.5h-0.5zM8.5 8h0.5v.5h-0.5zM14.5 8.5h0.5v.5h-0.5zM2.5 9h0.5v.5h-0.5zM10.5 9h0.5v.5h-0.5zM4 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM8.5 10h0.5v.5h-0.5zM10 10h1v.5h-1zM12 10h0.5v.5h-0.5zM2.5 10.5h0.5v.5h-0.5zM10 10.5h0.5v.5h-0.5zM20 10.5h0.5v.5h-0.5zM8.5 11h0.5v.5h-0.5zM18.5 11h0.5v.5h-0.5zM21.5 11h0.5v.5h-0.5zM2.5 11.5h0.5v.5h-0.5zM6.5 11.5h0.5v.5h-0.5zM20.5 11.5h0.5v.5h-0.5zM2.5 12h0.5v.5h-0.5zM4 12h0.5v.5h-0.5zM7.5 12h0.5v.5h-0.5zM11.5 12h0.5v.5h-0.5zM3.5 12.5h0.5v.5h-0.5zM5.5 12.5h0.5v.5h-0.5zM11.5 12.5h1v.5h-1zM18 12.5h0.5v.5h-0.5zM21 12.5h1v.5h-1zM6.5 13h0.5v.5h-0.5zM20.5 13h0.5v.5h-0.5zM3.5 13.5h0.5v.5h-0.5zM8.5 13.5h0.5v.5h-0.5zM19.5 14h0.5v.5h-0.5zM10.5 14.5h0.5v.5h-0.5zM13 14.5h0.5v.5h-0.5zM16.5 14.5h0.5v.5h-0.5zM8.5 15h0.5v.5h-0.5zM14 15h1v.5h-1zM13.5 15.5h0.5v.5h-0.5zM17.5 15.5h0.5v.5h-0.5zM18.5 15.5h0.5v.5h-0.5zM19.5 15.5h0.5v.5h-0.5zM8 16h0.5v.5h-0.5zM10 16h0.5v.5h-0.5zM14.5 16h0.5v.5h-0.5zM16 16h1v.5h-1zM20 16h0.5v.5h-0.5zM18 16.5h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM12.5 17h0.5v.5h-0.5zM8.5 18h0.5v.5h-0.5zM9 19h0.5v.5h-0.5zM10.5 20h0.5v.5h-0.5zM14.5 20h0.5v.5h-0.5zM13 20.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "cloud": [
    {
      "d": "M18 6L19 6L19 7L18 7ZM19 7L20 7L20 9L21 9L21 11L20 11L20 10L19 10ZM21 12L22 12L22 13L23 13L23 18L22 18L22 19L21 19L21 20L4 20L4 19L3 19L3 17L4 17L4 18L19 18L19 17L20 17L20 16L21 16ZM2 15L3 15L3 17L2 17Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M10 5L18 5L18 7L12 7L12 8L11 8L11 9L10 9L10 11L9 11L9 12L7 12L7 13L6 13L6 14L2 14L2 13L3 13L3 12L4 12L4 11L5 11L5 10L7 10L7 9L8 9L8 7L9 7L9 6L10 6ZM18 7L19 7L19 8L18 8Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M14 5h0.5v.5h-0.5zM10 6h0.5v.5h-0.5zM16 6h0.5v.5h-0.5zM17 6.5h0.5v.5h-0.5zM8.5 7.5h0.5v.5h-0.5zM9 8h0.5v.5h-0.5zM15 8h1v.5h-1zM7.5 9h0.5v.5h-0.5zM7 9.5h0.5v.5h-0.5zM8 9.5h0.5v.5h-0.5zM9 9.5h0.5v.5h-0.5zM13.5 10h0.5v.5h-0.5zM16.5 10h0.5v.5h-0.5zM8 10.5h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM16 11h1v.5h-1zM19.5 11h1v.5h-1zM10.5 11.5h0.5v.5h-0.5zM19.5 11.5h0.5v.5h-0.5zM5 12h0.5v.5h-0.5zM16 12h0.5v.5h-0.5zM3 12.5h0.5v.5h-0.5zM6 12.5h0.5v.5h-0.5zM9 12.5h0.5v.5h-0.5zM5 13h0.5v.5h-0.5zM8 13.5h0.5v.5h-0.5zM12 13.5h0.5v.5h-0.5zM19.5 13.5h0.5v.5h-0.5zM22 13.5h0.5v.5h-0.5zM2 14h0.5v.5h-0.5zM3.5 14h0.5v.5h-0.5zM8.5 14h0.5v.5h-0.5zM20 14h0.5v.5h-0.5zM14.5 14.5h0.5v.5h-0.5zM16 14.5h0.5v.5h-0.5zM12.5 15h0.5v.5h-0.5zM16 15h0.5v.5h-0.5zM3.5 15.5h1v.5h-1zM7.5 15.5h0.5v.5h-0.5zM13 15.5h0.5v.5h-0.5zM3 16h0.5v.5h-0.5zM4 16h0.5v.5h-0.5zM6 16h0.5v.5h-0.5zM22.5 16h0.5v.5h-0.5zM3 16.5h1v.5h-1zM5 16.5h0.5v.5h-0.5zM7 16.5h0.5v.5h-0.5zM8.5 16.5h0.5v.5h-0.5zM11 16.5h0.5v.5h-0.5zM12 16.5h0.5v.5h-0.5zM16.5 16.5h0.5v.5h-0.5zM5 17h0.5v.5h-0.5zM6 17h0.5v.5h-0.5zM19.5 17h0.5v.5h-0.5zM21 17h0.5v.5h-0.5zM4.5 17.5h0.5v.5h-0.5zM6 17.5h0.5v.5h-0.5zM8 17.5h0.5v.5h-0.5zM9 17.5h0.5v.5h-0.5zM21 17.5h0.5v.5h-0.5zM10.5 18h0.5v.5h-0.5zM20.5 18h0.5v.5h-0.5zM21.5 18h0.5v.5h-0.5zM7.5 18.5h0.5v.5h-0.5zM17.5 18.5h0.5v.5h-0.5zM4.5 19h0.5v.5h-0.5zM8 19h0.5v.5h-0.5zM11 19h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M15 5h0.5v.5h-0.5zM13 5.5h0.5v.5h-0.5zM9 6h0.5v.5h-0.5zM11 6h0.5v.5h-0.5zM12 6h0.5v.5h-0.5zM13 6h0.5v.5h-0.5zM16.5 6.5h0.5v.5h-0.5zM19 7h0.5v.5h-0.5zM12 7.5h1v.5h-1zM14 8.5h0.5v.5h-0.5zM9.5 9h0.5v.5h-0.5zM15 9h0.5v.5h-0.5zM16.5 9h0.5v.5h-0.5zM18 9h1v.5h-1zM10 9.5h0.5v.5h-0.5zM18 9.5h0.5v.5h-0.5zM20 9.5h1v.5h-1zM12.5 10h0.5v.5h-0.5zM15 10h1v.5h-1zM17 10h0.5v.5h-0.5zM19 10h0.5v.5h-0.5zM8.5 10.5h0.5v.5h-0.5zM11.5 10.5h0.5v.5h-0.5zM7.5 11h0.5v.5h-0.5zM19 11h0.5v.5h-0.5zM4.5 12h0.5v.5h-0.5zM8 12h0.5v.5h-0.5zM11.5 12h0.5v.5h-0.5zM14.5 12h0.5v.5h-0.5zM17 12h0.5v.5h-0.5zM16 12.5h0.5v.5h-0.5zM13 13h0.5v.5h-0.5zM16 13h0.5v.5h-0.5zM2.5 13.5h0.5v.5h-0.5zM6 13.5h1v.5h-1zM9.5 13.5h0.5v.5h-0.5zM16.5 13.5h0.5v.5h-0.5zM18.5 13.5h0.5v.5h-0.5zM4.5 14h0.5v.5h-0.5zM8 14h0.5v.5h-0.5zM17.5 14h0.5v.5h-0.5zM10.5 14.5h0.5v.5h-0.5zM20.5 14.5h0.5v.5h-0.5zM22 14.5h0.5v.5h-0.5zM3.5 15h0.5v.5h-0.5zM18 15h0.5v.5h-0.5zM21 15h1.5v.5h-1.5zM12 16h1v.5h-1zM17.5 16h0.5v.5h-0.5zM9 16.5h0.5v.5h-0.5zM10 16.5h0.5v.5h-0.5zM17.5 16.5h0.5v.5h-0.5zM19 16.5h0.5v.5h-0.5zM4.5 17h0.5v.5h-0.5zM11 17h0.5v.5h-0.5zM3.5 17.5h0.5v.5h-0.5zM17.5 17.5h0.5v.5h-0.5zM3 18h0.5v.5h-0.5zM14 18h0.5v.5h-0.5zM15.5 18h0.5v.5h-0.5zM17 18h0.5v.5h-0.5zM19.5 18h0.5v.5h-0.5zM7 19h0.5v.5h-0.5zM10 19h0.5v.5h-0.5zM11.5 19h0.5v.5h-0.5zM12.5 19h0.5v.5h-0.5zM4 19.5h0.5v.5h-0.5zM10.5 19.5h0.5v.5h-0.5zM15 19.5h0.5v.5h-0.5zM17.5 19.5h0.5v.5h-0.5zM19.5 19.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "mug": [
    {
      "d": "M7 1L9 1L9 4L8 4L8 3L7 3ZM12 1L13 1L13 4L12 4ZM16 6L17 6L17 7L16 7ZM21 9L22 9L22 11L23 11L23 17L22 17L22 19L18 19L18 21L17 21L17 22L4 22L4 21L3 21L3 19L4 19L4 20L15 20L15 19L16 19L16 17L20 17L20 16L21 16L21 12L18 12L18 14L16 14L16 10L21 10Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M4 6L16 6L16 7L18 7L18 9L17 9L17 8L6 8L6 9L5 9L5 14L3 14L3 7L4 7ZM18 9L21 9L21 10L18 10Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M5 6h0.5v.5h-0.5zM8.5 6h0.5v.5h-0.5zM9.5 6h0.5v.5h-0.5zM16.5 6h0.5v.5h-0.5zM9.5 6.5h0.5v.5h-0.5zM10 7h1v.5h-1zM15 7h0.5v.5h-0.5zM8.5 7.5h0.5v.5h-0.5zM13 7.5h0.5v.5h-0.5zM16.5 7.5h0.5v.5h-0.5zM7.5 8h0.5v.5h-0.5zM12 8h0.5v.5h-0.5zM16 8h0.5v.5h-0.5zM11.5 8.5h0.5v.5h-0.5zM13 8.5h0.5v.5h-0.5zM9 9h0.5v.5h-0.5zM21 9h0.5v.5h-0.5zM12.5 9.5h0.5v.5h-0.5zM15 9.5h0.5v.5h-0.5zM18 9.5h0.5v.5h-0.5zM8 10h0.5v.5h-0.5zM14.5 10h0.5v.5h-0.5zM3 11h0.5v.5h-0.5zM6 11h0.5v.5h-0.5zM9.5 11h0.5v.5h-0.5zM7 11.5h0.5v.5h-0.5zM12.5 11.5h1v.5h-1zM5.5 12h0.5v.5h-0.5zM21.5 12h0.5v.5h-0.5zM7 12.5h0.5v.5h-0.5zM11.5 12.5h0.5v.5h-0.5zM17 12.5h0.5v.5h-0.5zM21 13h0.5v.5h-0.5zM3.5 13.5h0.5v.5h-0.5zM14.5 13.5h0.5v.5h-0.5zM21 13.5h0.5v.5h-0.5zM13 14h0.5v.5h-0.5zM17.5 14h0.5v.5h-0.5zM21.5 14h0.5v.5h-0.5zM21.5 14.5h0.5v.5h-0.5zM11 15h0.5v.5h-0.5zM17.5 15h0.5v.5h-0.5zM5 15.5h0.5v.5h-0.5zM22 15.5h0.5v.5h-0.5zM7 16h0.5v.5h-0.5zM19 16h0.5v.5h-0.5zM20 16h0.5v.5h-0.5zM22.5 16h0.5v.5h-0.5zM11 16.5h1v.5h-1zM12.5 16.5h1v.5h-1zM18.5 16.5h0.5v.5h-0.5zM22 16.5h0.5v.5h-0.5zM3 17h0.5v.5h-0.5zM5.5 17h0.5v.5h-0.5zM6.5 17h0.5v.5h-0.5zM7.5 17h0.5v.5h-0.5zM11.5 17h0.5v.5h-0.5zM16 17h0.5v.5h-0.5zM3.5 17.5h0.5v.5h-0.5zM15 17.5h0.5v.5h-0.5zM16 17.5h0.5v.5h-0.5zM17.5 17.5h0.5v.5h-0.5zM9 18h0.5v.5h-0.5zM6 18.5h0.5v.5h-0.5zM15.5 18.5h0.5v.5h-0.5zM4 19h0.5v.5h-0.5zM11 19h0.5v.5h-0.5zM8.5 19.5h0.5v.5h-0.5zM11.5 19.5h0.5v.5h-0.5zM8 20.5h0.5v.5h-0.5zM15 20.5h0.5v.5h-0.5zM4 21h0.5v.5h-0.5zM9.5 21h0.5v.5h-0.5zM5.5 21.5h0.5v.5h-0.5zM16 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M12 2.5h0.5v.5h-0.5zM7 6h0.5v.5h-0.5zM11.5 6h0.5v.5h-0.5zM15.5 6h0.5v.5h-0.5zM7.5 6.5h0.5v.5h-0.5zM11 6.5h1v.5h-1zM6 7h0.5v.5h-0.5zM7.5 7h0.5v.5h-0.5zM14.5 7h0.5v.5h-0.5zM7.5 7.5h0.5v.5h-0.5zM4.5 8h0.5v.5h-0.5zM7 8h0.5v.5h-0.5zM8.5 8h0.5v.5h-0.5zM10 8h0.5v.5h-0.5zM17.5 8h0.5v.5h-0.5zM4 8.5h0.5v.5h-0.5zM8 8.5h0.5v.5h-0.5zM5.5 9h0.5v.5h-0.5zM7 9h0.5v.5h-0.5zM10.5 9h0.5v.5h-0.5zM16 9h0.5v.5h-0.5zM6.5 9.5h0.5v.5h-0.5zM9 9.5h0.5v.5h-0.5zM13.5 9.5h0.5v.5h-0.5zM4.5 10h0.5v.5h-0.5zM8.5 10h1.5v.5h-1.5zM14 10h0.5v.5h-0.5zM17 10h0.5v.5h-0.5zM19.5 10h0.5v.5h-0.5zM17 10.5h0.5v.5h-0.5zM10.5 11h0.5v.5h-0.5zM12.5 11h0.5v.5h-0.5zM14.5 11h0.5v.5h-0.5zM18 11h1v.5h-1zM6.5 11.5h0.5v.5h-0.5zM4 12.5h0.5v.5h-0.5zM22.5 12.5h0.5v.5h-0.5zM7.5 13h0.5v.5h-0.5zM9 13.5h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM9.5 14h0.5v.5h-0.5zM10.5 14h0.5v.5h-0.5zM14 14h0.5v.5h-0.5zM16.5 14h0.5v.5h-0.5zM10 15h0.5v.5h-0.5zM14.5 15h0.5v.5h-0.5zM6 15.5h0.5v.5h-0.5zM12.5 15.5h0.5v.5h-0.5zM8 16h0.5v.5h-0.5zM21.5 16h0.5v.5h-0.5zM4 16.5h0.5v.5h-0.5zM3.5 17h1v.5h-1zM5 17h0.5v.5h-0.5zM10.5 17h0.5v.5h-0.5zM3 17.5h0.5v.5h-0.5zM4.5 17.5h0.5v.5h-0.5zM5.5 17.5h1v.5h-1zM7.5 17.5h0.5v.5h-0.5zM8.5 17.5h0.5v.5h-0.5zM19.5 17.5h0.5v.5h-0.5zM3 18h0.5v.5h-0.5zM10 18h0.5v.5h-0.5zM14.5 18h0.5v.5h-0.5zM21 18h0.5v.5h-0.5zM14 18.5h0.5v.5h-0.5zM11 19.5h0.5v.5h-0.5zM6 20.5h0.5v.5h-0.5zM7 21h0.5v.5h-0.5zM10 21h1v.5h-1zM16.5 21h0.5v.5h-0.5zM4.5 21.5h1v.5h-1zM12 21.5h0.5v.5h-0.5zM15.5 21.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ],
  "rocket": [
    {
      "d": "M14 2L15 2L15 3L14 3ZM15 4L16 4L16 5L17 5L17 9L18 9L18 13L17 13L17 14L16 14L16 12L15 12L15 11L16 11L16 7L15 7ZM6 11L7 11L7 12L6 12ZM17 14L18 14L18 16L16 16L16 15L17 15ZM7 15L8 15L8 16L7 16ZM8 16L9 16L9 18L8 18ZM7 16L7 18L8 18L8 19L7 19L7 20L5 20L5 21L4 21L4 22L3 22L3 19L4 19L4 18L5 18L5 17L6 17L6 16ZM14 15L15 15L15 16L14 16ZM15 16L16 16L16 18L15 18L15 20L14 20L14 21L13 21L13 23L11 23L11 21L10 21L10 20L9 20L9 18L10 18L10 19L12 19L12 18L13 18L13 16L14 16L14 17L15 17ZM18 16L19 16L19 17L18 17ZM16 18L20 18L20 19L21 19L21 22L20 22L20 21L19 21L19 20L17 20L17 19L16 19Z",
      "fill": "#000",
      "opacity": 0.18,
      "grain": false
    },
    {
      "d": "M11 1L13 1L13 2L14 2L14 3L15 3L15 4L11 4L11 6L10 6L10 7L9 7L9 11L8 11L8 14L7 14L7 13L6 13L6 12L7 12L7 11L6 11L6 9L7 9L7 5L8 5L8 4L9 4L9 2L11 2Z",
      "fill": "#fff",
      "opacity": 0.2,
      "grain": false
    },
    {
      "d": "M14.5 2h0.5v.5h-0.5zM12 2.5h0.5v.5h-0.5zM13 2.5h0.5v.5h-0.5zM14 3.5h0.5v.5h-0.5zM8.5 4h0.5v.5h-0.5zM8.5 4.5h1v.5h-1zM11 4.5h0.5v.5h-0.5zM14 5h0.5v.5h-0.5zM11.5 7h0.5v.5h-0.5zM11.5 7.5h0.5v.5h-0.5zM13 7.5h1v.5h-1zM12.5 8h1v.5h-1zM15.5 8h1.5v.5h-1.5zM6.5 9h0.5v.5h-0.5zM10 9h0.5v.5h-0.5zM11 9h0.5v.5h-0.5zM16.5 9h0.5v.5h-0.5zM7.5 9.5h0.5v.5h-0.5zM11.5 9.5h0.5v.5h-0.5zM13 9.5h0.5v.5h-0.5zM7.5 10h0.5v.5h-0.5zM17.5 10h0.5v.5h-0.5zM15 10.5h0.5v.5h-0.5zM16.5 10.5h0.5v.5h-0.5zM12.5 11h0.5v.5h-0.5zM14.5 11h0.5v.5h-0.5zM17 11h0.5v.5h-0.5zM13 11.5h0.5v.5h-0.5zM7.5 12h0.5v.5h-0.5zM12.5 12h0.5v.5h-0.5zM15.5 12h0.5v.5h-0.5zM16 12.5h1v.5h-1zM10 13.5h0.5v.5h-0.5zM11.5 13.5h0.5v.5h-0.5zM14 13.5h0.5v.5h-0.5zM7 14h0.5v.5h-0.5zM14.5 14h0.5v.5h-0.5zM13 14.5h0.5v.5h-0.5zM15 14.5h0.5v.5h-0.5zM16.5 15h0.5v.5h-0.5zM10 15.5h0.5v.5h-0.5zM11.5 15.5h0.5v.5h-0.5zM13.5 16h0.5v.5h-0.5zM17 16h0.5v.5h-0.5zM18.5 16h0.5v.5h-0.5zM5 16.5h0.5v.5h-0.5zM8 16.5h0.5v.5h-0.5zM14.5 17.5h0.5v.5h-0.5zM18.5 17.5h0.5v.5h-0.5zM4.5 18.5h0.5v.5h-0.5zM9 18.5h0.5v.5h-0.5zM10.5 18.5h0.5v.5h-0.5zM17 18.5h0.5v.5h-0.5zM11 19h0.5v.5h-0.5zM13 19h0.5v.5h-0.5zM17.5 19h0.5v.5h-0.5zM12.5 19.5h1v.5h-1zM12 20h0.5v.5h-0.5zM19 20.5h1v.5h-1zM12 21.5h0.5v.5h-0.5z",
      "fill": "#fff",
      "opacity": 0.07,
      "grain": true
    },
    {
      "d": "M11.5 1h0.5v.5h-0.5zM12.5 1.5h0.5v.5h-0.5zM9.5 2.5h0.5v.5h-0.5zM11 3h0.5v.5h-0.5zM11.5 3.5h0.5v.5h-0.5zM12 4h0.5v.5h-0.5zM15.5 4.5h0.5v.5h-0.5zM10.5 5h0.5v.5h-0.5zM15 5h0.5v.5h-0.5zM8 5.5h1v.5h-1zM10 6h0.5v.5h-0.5zM13.5 6h0.5v.5h-0.5zM15.5 6h0.5v.5h-0.5zM7.5 7h0.5v.5h-0.5zM14 7h0.5v.5h-0.5zM10 7.5h0.5v.5h-0.5zM15 7.5h0.5v.5h-0.5zM16.5 7.5h0.5v.5h-0.5zM10 8h0.5v.5h-0.5zM13.5 8h0.5v.5h-0.5zM9 8.5h0.5v.5h-0.5zM10.5 8.5h0.5v.5h-0.5zM14 8.5h0.5v.5h-0.5zM6 9h0.5v.5h-0.5zM10.5 9h0.5v.5h-0.5zM11 9.5h0.5v.5h-0.5zM13.5 9.5h0.5v.5h-0.5zM8 10h0.5v.5h-0.5zM16 10h0.5v.5h-0.5zM9 10.5h0.5v.5h-0.5zM13 10.5h0.5v.5h-0.5zM9.5 11h0.5v.5h-0.5zM14 11h0.5v.5h-0.5zM6 11.5h0.5v.5h-0.5zM12 11.5h0.5v.5h-0.5zM15 11.5h0.5v.5h-0.5zM11 12h1v.5h-1zM7 12.5h0.5v.5h-0.5zM8.5 12.5h1v.5h-1zM14 12.5h0.5v.5h-0.5zM8 13h0.5v.5h-0.5zM10 14h0.5v.5h-0.5zM12 14.5h0.5v.5h-0.5zM6 15h0.5v.5h-0.5zM13.5 15h0.5v.5h-0.5zM12.5 15.5h1v.5h-1zM17 15.5h0.5v.5h-0.5zM5.5 16h0.5v.5h-0.5zM6.5 16h1v.5h-1zM9 16h0.5v.5h-0.5zM11 16h0.5v.5h-0.5zM12 16h0.5v.5h-0.5zM6.5 16.5h0.5v.5h-0.5zM13.5 16.5h0.5v.5h-0.5zM17 16.5h0.5v.5h-0.5zM5.5 17h0.5v.5h-0.5zM17.5 18h1v.5h-1zM5 19h0.5v.5h-0.5zM19 19h0.5v.5h-0.5zM5 19.5h0.5v.5h-0.5zM12 19.5h0.5v.5h-0.5zM13.5 19.5h0.5v.5h-0.5zM18.5 19.5h0.5v.5h-0.5zM4.5 20.5h0.5v.5h-0.5zM11.5 20.5h0.5v.5h-0.5zM12.5 20.5h0.5v.5h-0.5z",
      "fill": "#000",
      "opacity": 0.07,
      "grain": true
    }
  ]
};
