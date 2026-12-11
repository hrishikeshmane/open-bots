/**
 * OpenBots' characters, copied from packages/bot-ui/src/avatar (SYNC.md: copy; regenerate with
 * `node apps/bot-mobile/scripts/sync-avatar-art.mjs` after a change there). Every character of
 * both families at rest and in each state's pose: a body path in the Bot's colour and two white eyes.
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
  readonly eyes: { readonly transform: string | null; readonly rects: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

export type Pose = "rest" | "idle" | "working" | "needs-you" | "done" | "asleep" | "failed";

export const STILLS: Readonly<Record<string, Readonly<Record<Pose, Still>>>> = {
  "bubble": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M2 1L10 1L10 2L11 2L11 8L10 8L10 9L5 9L5 10L4 10L4 11L3 11L3 12L2 12L2 8L1 8L1 2L2 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "antenna": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M4 0L8 0L8 2L7 2L7 3L11 3L11 5L12 5L12 8L11 8L11 11L10 11L10 12L7 12L7 11L5 11L5 12L2 12L2 11L1 11L1 8L0 8L0 5L1 5L1 3L5 3L5 2L4 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "kit": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L2 1L2 2L3 2L3 3L4 3L4 4L8 4L8 3L9 3L9 2L10 2L10 1L11 1L11 7L12 7L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 7L1 7Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "cub": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 1L3 1L3 3L9 3L9 1L11 1L11 3L10 3L10 4L11 4L11 5L12 5L12 8L11 8L11 10L10 10L10 11L2 11L2 10L1 10L1 8L0 8L0 5L1 5L1 4L2 4L2 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "sprout": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 7h1v1h-1zM3 6h1v1h-1zM4 7h1v1h-1zM7 7h1v1h-1zM8 6h1v1h-1zM9 7h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 1L7 1L7 0L9 0L9 1L8 1L8 2L7 2L7 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L5 4L5 2L4 2L4 1L3 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "onigiri": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 7h1v1h-1zM3 6h1v1h-1zM4 7h1v1h-1zM7 7h1v1h-1zM8 6h1v1h-1zM9 7h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 5L10 5L10 7L11 7L11 9L12 9L12 11L11 11L11 12L1 12L1 11L0 11L0 9L1 9L1 7L2 7L2 5L3 5L3 3L4 3L4 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "wisp": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 12L9 12L9 11L7 11L7 12L5 12L5 11L3 11L3 12L1 12L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "saucer": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 2,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 2,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 4h1v1h-1zM3 3h1v1h-1zM4 4h1v1h-1zM7 4h1v1h-1zM8 3h1v1h-1zM9 4h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 4,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L9 2L9 3L10 3L10 6L12 6L12 8L11 8L11 9L9 9L9 10L8 10L8 9L4 9L4 10L3 10L3 9L1 9L1 8L0 8L0 6L2 6L2 3L3 3ZM3 10L3 11L2 11L2 10ZM9 10L10 10L10 11L9 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "acorn": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 7h1v1h-1zM3 6h1v1h-1zM4 7h1v1h-1zM7 7h1v1h-1zM8 6h1v1h-1zM9 7h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 2L10 2L10 3L11 3L11 5L10 5L10 9L9 9L9 10L8 10L8 11L7 11L7 12L5 12L5 11L4 11L4 10L3 10L3 9L2 9L2 5L1 5L1 3L2 3L2 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "mushroom": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 4L12 4L12 7L8 7L8 10L9 10L9 11L3 11L3 10L4 10L4 7L0 7L0 4L1 4L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "tofu": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M1 2L11 2L11 3L12 3L12 9L11 9L11 10L1 10L1 9L0 9L0 3L1 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "bunny": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 7h1v1h-1zM3 6h1v1h-1zM4 7h1v1h-1zM7 7h1v1h-1zM8 6h1v1h-1zM9 7h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L5 0L5 4L7 4L7 2L8 2L8 1L11 1L11 2L10 2L10 3L9 3L9 4L10 4L10 5L11 5L11 10L10 10L10 11L2 11L2 10L1 10L1 5L2 5L2 4L3 4Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "fish": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 6,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M1 6h1v1h-1zM2 5h1v1h-1zM3 6h1v1h-1zM6 6h1v1h-1zM7 5h1v1h-1zM8 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 2,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 6,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 1L7 1L7 2L8 2L8 3L9 3L9 4L10 4L10 3L11 3L11 2L12 2L12 10L11 10L11 9L10 9L10 8L9 8L9 9L8 9L8 10L3 10L3 9L2 9L2 8L1 8L1 4L2 4L2 3L3 3L3 2L5 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 6,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "octo": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 3L11 3L11 8L12 8L12 11L11 11L11 10L10 10L10 9L9 9L9 11L8 11L8 10L7 10L7 9L5 9L5 10L4 10L4 11L3 11L3 9L2 9L2 10L1 10L1 11L0 11L0 8L1 8L1 3L2 3L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "crab": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M0 1L1 1L1 2L2 2L2 1L3 1L3 3L2 3L2 4L10 4L10 3L9 3L9 1L10 1L10 2L11 2L11 1L12 1L12 3L11 3L11 5L12 5L12 8L11 8L11 10L10 10L10 9L9 9L9 11L8 11L8 9L4 9L4 11L3 11L3 9L2 9L2 10L1 10L1 8L0 8L0 5L1 5L1 3L0 3ZM1 10L1 11L0 11L0 10ZM11 10L12 10L12 11L11 11Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "bat": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 6h1v1h-1zM3 5h1v1h-1zM4 6h1v1h-1zM7 6h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L4 1L4 2L5 2L5 3L7 3L7 2L8 2L8 1L9 1L9 5L10 5L10 4L11 4L11 3L12 3L12 9L11 9L11 8L10 8L10 7L9 7L9 9L8 9L8 10L4 10L4 9L3 9L3 7L2 7L2 8L1 8L1 9L0 9L0 3L1 3L1 4L2 4L2 5L3 5Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "cactus": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 1L9 1L9 2L10 2L10 6L11 6L11 4L12 4L12 7L10 7L10 11L2 11L2 6L0 6L0 3L1 3L1 5L2 5L2 2L3 2Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "cloud": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 6,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 7h1v1h-1zM3 6h1v1h-1zM4 7h1v1h-1zM7 7h1v1h-1zM8 6h1v1h-1zM9 7h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 2L7 2L7 3L8 3L8 4L9 4L9 3L11 3L11 5L12 5L12 9L11 9L11 10L1 10L1 9L0 9L0 6L1 6L1 5L2 5L2 3L3 3Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 7,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "mug": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 6,
            "y": 5,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 6,
            "y": 4,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M1 6h1v1h-1zM2 5h1v1h-1zM3 6h1v1h-1zM6 6h1v1h-1zM7 5h1v1h-1zM8 6h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 2,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 6,
            "y": 6,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M3 0L4 0L4 1L3 1ZM4 1L5 1L5 2L4 2ZM6 0L7 0L7 1L6 1ZM7 1L8 1L8 2L7 2ZM1 3L9 3L9 4L11 4L11 9L9 9L9 10L8 10L8 11L2 11L2 10L1 10ZM10 5L9 5L9 8L10 8Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 6,
            "y": 6,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    }
  },
  "rocket": {
    "rest": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "idle": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "working": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": "translate(-1 1)",
        "rects": [
          {
            "x": 4,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          },
          {
            "x": 7,
            "y": 4,
            "w": 1,
            "h": 2,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "needs-you": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          },
          {
            "x": 7,
            "y": 3,
            "w": 1,
            "h": 3,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "done": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [],
        "happy": {
          "d": "M2 5h1v1h-1zM3 4h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM8 4h1v1h-1zM9 5h1v1h-1z",
          "stroke": null
        }
      }
    },
    "asleep": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 3,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 2,
            "h": 1,
            "r": 0
          }
        ],
        "happy": null
      }
    },
    "failed": {
      "box": 12,
      "family": "pixel",
      "body": {
        "d": "M5 0L7 0L7 1L8 1L8 2L9 2L9 3L10 3L10 8L11 8L11 11L10 11L10 10L9 10L9 9L8 9L8 11L7 11L7 12L5 12L5 11L4 11L4 9L3 9L3 10L2 10L2 11L1 11L1 8L2 8L2 3L3 3L3 2L4 2L4 1L5 1Z",
        "round": null,
        "transform": null
      },
      "eyes": {
        "transform": null,
        "rects": [
          {
            "x": 4,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          },
          {
            "x": 7,
            "y": 5,
            "w": 1,
            "h": 1,
            "r": 0
          }
        ],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "rects": [],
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
        "happy": null
      }
    }
  }
};
