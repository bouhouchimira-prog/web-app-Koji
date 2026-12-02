import { associationApple } from "../../../lib/liens-universels";

// Universal Links d'iOS (lot E) : JSON servi sans extension ni redirection,
// comme Apple l'exige. Identifiant d'équipe : variable APPLE_TEAM_ID (Vercel).
// Côté app : ios/Runner/RunnerClient.entitlements (applinks:getkoji.io).
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(JSON.stringify(associationApple(process.env.APPLE_TEAM_ID)), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" }
  });
}
