import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [
      { data: posts, error: postsError },
      { data: challenges, error: challengesError },
      { data: signals, error: signalsError },
    ] = await Promise.all([
      supabaseAdmin
        .from("posts")
        .select(
          "id, title, description, content_type, created_at, thumbnail_path, storage_path, price_cents, user_id",
        )
        .eq("is_public", true)
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("challenges")
        .select("*")
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("signals")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);

    if (postsError) {
      console.error("Community feed posts query failed:", postsError);
      return NextResponse.json(
        { error: "Failed to load community posts." },
        { status: 500 },
      );
    }

    if (challengesError) {
      console.error("Community feed challenges query failed:", challengesError);
    }

    if (signalsError) {
      console.error("Community feed signals query failed:", signalsError);
    }

    const profileIds = Array.from(
      new Set((posts || []).map((post) => post.user_id).filter(Boolean)),
    );

    let profileMap = new Map<
      string,
      { display_name: string | null; avatar_url: string | null }
    >();

    if (profileIds.length > 0) {
      const { data: profileRows, error: profilesError } = await supabaseAdmin
        .from("profiles")
        .select("id, display_name, avatar_url")
        .in("id", profileIds);

      if (profilesError) {
        console.error("Community feed profiles query failed:", profilesError);
      } else {
        profileMap = new Map(
          (profileRows || []).map((profile) => [
            profile.id,
            {
              display_name: profile.display_name,
              avatar_url: profile.avatar_url,
            },
          ]),
        );
      }
    }

    const postsWithProfiles = (posts || []).map((post) => ({
      ...post,
      profiles: profileMap.get(post.user_id) ?? null,
    }));

    return NextResponse.json({
      posts: postsWithProfiles,
      challenges: challenges || [],
      signals: signals || [],
    });
  } catch (error) {
    console.error("Community feed route failed:", error);
    return NextResponse.json(
      { error: "Failed to load community feed." },
      { status: 500 },
    );
  }
}
