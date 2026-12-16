//! Core types and gate rules. No IO, no async.

use serde::{Deserialize, Serialize};

pub mod tools;

/// How much damage an action can do. Ordered from least to most risky.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Risk {
    Read,
    Reversible,
    External,
    Irreversible,
}

/// How much human involvement a call needs. Ordered from loosest to tightest,
/// so the tighter of two gates is `max(a, b)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Gate {
    None,
    ReviewAfter,
    ApproveBefore,
    AlwaysHuman,
}

/// Trust level earned per action kind. Ordered from least to most trusted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    Draft,
    Ask,
    ActThenReport,
    Autonomous,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    pub title: String,
    pub action_kind: String,
    pub risk: Risk,
    pub gate: Gate,
    #[serde(default)]
    pub depends_on: Vec<String>,
    pub done_when: String,
    pub rollback: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub goal: String,
    #[serde(default)]
    pub assumptions: Vec<String>,
    pub steps: Vec<Step>,
    #[serde(default)]
    pub stop_if: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReportStatus {
    Done,
    NeedsApproval,
    NeedsReplan,
    Blocked,
}

/// Maximum length of a worker report summary, in characters.
pub const REPORT_SUMMARY_MAX: usize = 600;

/// Gate required by policy for a given risk at a given trust level.
///
/// The per-level mapping is the starting default; see docs/PLAN.md.
pub fn policy_gate(risk: Risk, level: Level) -> Gate {
    match (risk, level) {
        (Risk::Read, _) => Gate::None,
        (Risk::Irreversible, _) => Gate::AlwaysHuman,
        (_, Level::Draft) => Gate::AlwaysHuman,
        (_, Level::Ask) => Gate::ApproveBefore,
        (_, Level::ActThenReport) => Gate::ReviewAfter,
        (_, Level::Autonomous) => Gate::None,
    }
}

/// The gate that actually applies: the tighter of the plan's gate and policy.
pub fn effective_gate(plan_gate: Gate, risk: Risk, level: Level) -> Gate {
    plan_gate.max(policy_gate(risk, level))
}

/// Cap a level at an action kind's ceiling.
pub fn capped_level(level: Level, ceiling: Level) -> Level {
    level.min(ceiling)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RISKS: [Risk; 4] = [
        Risk::Read,
        Risk::Reversible,
        Risk::External,
        Risk::Irreversible,
    ];
    const GATES: [Gate; 4] = [
        Gate::None,
        Gate::ReviewAfter,
        Gate::ApproveBefore,
        Gate::AlwaysHuman,
    ];
    const LEVELS: [Level; 4] = [
        Level::Draft,
        Level::Ask,
        Level::ActThenReport,
        Level::Autonomous,
    ];

    #[test]
    fn effective_gate_is_never_looser_than_either_input() {
        for r in RISKS {
            for g in GATES {
                for l in LEVELS {
                    let e = effective_gate(g, r, l);
                    assert!(e >= g, "{e:?} looser than plan gate {g:?}");
                    assert!(
                        e >= policy_gate(r, l),
                        "{e:?} looser than policy for {r:?}/{l:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn read_needs_no_gate_and_irreversible_always_needs_a_human() {
        for l in LEVELS {
            assert_eq!(policy_gate(Risk::Read, l), Gate::None);
            assert_eq!(policy_gate(Risk::Irreversible, l), Gate::AlwaysHuman);
        }
    }

    #[test]
    fn level_is_capped_at_ceiling() {
        assert_eq!(capped_level(Level::Autonomous, Level::Ask), Level::Ask);
        assert_eq!(capped_level(Level::Draft, Level::Autonomous), Level::Draft);
    }

    #[test]
    fn plan_round_trips_as_camel_case_json() {
        let json = r#"{
            "goal": "Open a PR",
            "steps": [{
                "id": "s1", "title": "Commit", "actionKind": "git.commit_branch",
                "risk": "reversible", "gate": "approve_before",
                "dependsOn": [], "doneWhen": "branch pushed", "rollback": "delete branch"
            }]
        }"#;
        let plan: Plan = serde_json::from_str(json).unwrap();
        assert_eq!(plan.steps[0].gate, Gate::ApproveBefore);
        let back = serde_json::to_value(&plan).unwrap();
        assert_eq!(back["steps"][0]["actionKind"], "git.commit_branch");
    }
}
