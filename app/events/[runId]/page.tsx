import Dashboard from "@/components/Dashboard";

export const dynamic = "force-dynamic";

export default async function EventPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  return <Dashboard runId={runId} />;
}
