import type { MessageRow } from "@/lib/learnerMail";
import { formatDate } from "@/lib/utils";

const WHO: Record<string, string> = { academy: "Whole academy", course: "Course learners", "not-enrolled": "Not yet on course", stalled: "Gone quiet on course" };

export default function MessageHistory({ rows, showSender }: { rows: MessageRow[]; showSender: boolean }) {
  return (
    <div className="app-card p-6" data-testid="message-history">
      <h2 className="text-lg font-bold text-gray-900 mb-3">Sent emails</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500" data-testid="history-empty">Nothing has been sent yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b border-gray-200">
                <th className="py-2 pr-4 font-semibold">Sent</th>
                <th className="py-2 pr-4 font-semibold">Subject</th>
                <th className="py-2 pr-4 font-semibold">To</th>
                {showSender && <th className="py-2 pr-4 font-semibold">By</th>}
                <th className="py-2 font-semibold">Delivered</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-100 align-top" data-testid="history-row">
                  <td className="py-2 pr-4 whitespace-nowrap text-gray-600">{formatDate(r.created_at)}</td>
                  <td className="py-2 pr-4 text-gray-900">{r.kind === "promotion" ? "📣 " : ""}{r.subject}</td>
                  <td className="py-2 pr-4 text-gray-600">{WHO[r.scope] ?? r.scope}{r.course_title ? `: ${r.course_title}` : ""}</td>
                  {showSender && <td className="py-2 pr-4 text-gray-600">{r.sender_name}</td>}
                  <td className="py-2 text-gray-600 whitespace-nowrap">{r.sent_count} of {r.recipient_count}{r.failed_count ? ` (${r.failed_count} failed)` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
