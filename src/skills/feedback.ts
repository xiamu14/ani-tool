import type { Database } from "bun:sqlite";

export type FeedbackOutcome = "success" | "fail" | "correction";

export interface SkillFeedbackEntry {
  readonly id: number;
  readonly skillName: string;
  readonly outcome: FeedbackOutcome;
  readonly note: string;
  readonly agent?: string;
  readonly createdAt: string;
}

interface FeedbackRow {
  id: number;
  skill_name: string;
  outcome: string;
  note: string;
  agent: string | null;
  created_at: string;
}

export class SkillFeedbackStore {
  constructor(private readonly db: Database) {}

  record(params: {
    skillName: string;
    outcome: FeedbackOutcome;
    note: string;
    agent?: string;
  }): SkillFeedbackEntry {
    const createdAt = new Date().toISOString();
    const res = this.db
      .query(
        `INSERT INTO skill_feedback (skill_name, outcome, note, agent, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .run(params.skillName, params.outcome, params.note, params.agent ?? null, createdAt);
    return {
      id: Number(res.lastInsertRowid),
      skillName: params.skillName,
      outcome: params.outcome,
      note: params.note,
      agent: params.agent,
      createdAt,
    };
  }

  list(skillName?: string): SkillFeedbackEntry[] {
    const rows = skillName
      ? this.db
          .query<FeedbackRow, [string]>(
            `SELECT id, skill_name, outcome, note, agent, created_at
             FROM skill_feedback WHERE skill_name = ?1 ORDER BY id DESC`
          )
          .all(skillName)
      : this.db
          .query<FeedbackRow, []>(
            `SELECT id, skill_name, outcome, note, agent, created_at
             FROM skill_feedback ORDER BY id DESC LIMIT 100`
          )
          .all();
    return rows.map((row) => ({
      id: row.id,
      skillName: row.skill_name,
      outcome: row.outcome as FeedbackOutcome,
      note: row.note,
      ...(row.agent ? { agent: row.agent } : {}),
      createdAt: row.created_at,
    }));
  }
}
