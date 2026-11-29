import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { can } from "@/lib/enterprise/teamRules";
import { LESSON_KEYS, TRAINING, findModule, moduleProgress, publicQuiz, scoreQuiz } from "@/lib/enterprise/training";

async function progressFor(userId: string, ownerId: string) {
  const { data } = await supabaseAdmin.from("enterprise_training_progress").select("lesson_key, quiz_score").eq("user_id", userId).eq("owner_id", ownerId);
  const done = new Set<string>();
  const quizzes = new Map<string, number>();
  for (const row of data ?? []) {
    if (row.lesson_key.startsWith("quiz:")) quizzes.set(row.lesson_key.slice(5), row.quiz_score ?? 0);
    else done.add(row.lesson_key);
  }
  return { done, quizzes };
}

/** GET /api/agency/learn — the modules, your progress, and (admins) the team's. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const { done, quizzes } = await progressFor(auth.actor.userId, auth.userId);
  const modules = TRAINING.map((m) => ({
    key: m.key,
    title: m.title,
    summary: m.summary,
    minutes: m.minutes,
    recommended: m.forRoles.includes(auth.actor.role),
    lessons: m.lessons.map((l) => ({ ...l, done: done.has(l.key) })),
    quiz: publicQuiz(m),
    progress: moduleProgress(m, done, quizzes.get(m.key) ?? null),
  }));

  let team: Array<{ user_id: string; email: string; role: string; complete: number }> | null = null;
  if (can(auth.actor.role, "manage") && !auth.actor.clientScope.limited) {
    const [{ data: members }, { data: rows }] = await Promise.all([
      supabaseAdmin.from("enterprise_members").select("user_id, email, role").eq("owner_id", auth.userId).eq("status", "active"),
      supabaseAdmin.from("enterprise_training_progress").select("user_id, lesson_key, quiz_score").eq("owner_id", auth.userId),
    ]);
    team = (members ?? [])
      .filter((m) => m.user_id)
      .map((m) => {
        const mine = (rows ?? []).filter((r) => r.user_id === m.user_id);
        const lessons = new Set(mine.filter((r) => !r.lesson_key.startsWith("quiz:")).map((r) => r.lesson_key as string));
        const scores = new Map(mine.filter((r) => r.lesson_key.startsWith("quiz:")).map((r) => [String(r.lesson_key).slice(5), r.quiz_score ?? 0]));
        return {
          user_id: m.user_id as string,
          email: m.email as string,
          role: m.role as string,
          complete: TRAINING.filter((mod) => moduleProgress(mod, lessons, scores.get(mod.key) ?? null).complete).length,
        };
      });
  }
  return NextResponse.json({ modules, team, total: TRAINING.length });
}

/**
 * POST /api/agency/learn — { lesson } marks a lesson done; { quiz: moduleKey, answers: number[] } scores a
 * quiz on the server (the page never gets the answers) and keeps your best score.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const base = { user_id: auth.actor.userId, owner_id: auth.userId };

  if (typeof body.lesson === "string") {
    if (!LESSON_KEYS.has(body.lesson)) return NextResponse.json({ error: "Unknown lesson." }, { status: 404 });
    await supabaseAdmin.from("enterprise_training_progress").upsert({ ...base, lesson_key: body.lesson, completed_at: new Date().toISOString() });
    return NextResponse.json({ ok: true });
  }
  if (typeof body.quiz === "string") {
    const found = findModule(body.quiz);
    if (!found) return NextResponse.json({ error: "Unknown module." }, { status: 404 });
    const result = scoreQuiz(found, body.answers);
    const key = `quiz:${found.key}`;
    const { data: previous } = await supabaseAdmin.from("enterprise_training_progress").select("quiz_score").eq("user_id", base.user_id).eq("owner_id", base.owner_id).eq("lesson_key", key).maybeSingle();
    if (!previous || (previous.quiz_score ?? 0) < result.score) {
      await supabaseAdmin.from("enterprise_training_progress").upsert({ ...base, lesson_key: key, quiz_score: result.score, completed_at: new Date().toISOString() });
    }
    return NextResponse.json({
      ...result,
      explanations: found.quiz.map((q) => q.why),
    });
  }
  return NextResponse.json({ error: "Mark a lesson, or answer a quiz." }, { status: 400 });
}
