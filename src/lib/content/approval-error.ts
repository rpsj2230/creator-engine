// The database's own words when it refuses an approval, in the owner's terms.
// Pure.
export function approvalProblem(message: string): string {
  if (/scoring under 85/i.test(message)) {
    return "The database still has its old rule that refuses posts scoring under 85. Run the one-time SQL step (migration 0034, given in the chat) in Supabase; Approve as it is then works.";
  }
  return message;
}
