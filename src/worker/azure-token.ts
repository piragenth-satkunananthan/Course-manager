// Tokens of the main VM's managed identity (ADR-0008, ADR-0010): no Azure key is stored anywhere.
const kept = new Map<string, { value: string; until: number }>(); // by resource, until 5 minutes before each expires

export async function azureToken(resource: string) {
  const known = kept.get(resource);
  if (known && Date.now() < known.until) return known.value;
  const imds = process.env.AZURE_IMDS_URL ?? "http://169.254.169.254";
  const res = await fetch(`${imds}/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(resource)}`, { headers: { Metadata: "true" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`managed identity token: ${res.status}`);
  const t = (await res.json()) as { access_token: string; expires_on: string };
  kept.set(resource, { value: t.access_token, until: Number(t.expires_on) * 1000 - 5 * 60_000 });
  return t.access_token;
}
