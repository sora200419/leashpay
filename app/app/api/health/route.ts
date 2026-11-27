import { connection } from "next/server";

// Health check used by the post-deploy smoke test (Vercel) and CI.
// Runs per request (never prerendered) so it proves the live server answers.
// Returns only public configuration; never secrets.
export async function GET() {
  await connection();
  return Response.json({
    status: "ok",
    network: "devnet",
    programId: process.env.NEXT_PUBLIC_PROGRAM_ID ?? null,
    time: new Date().toISOString(),
  });
}
