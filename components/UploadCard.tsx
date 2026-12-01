"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  UploadCloud,
} from "lucide-react";

interface ApiValidationError {
  sheet?: string | null;
  row?: number | null;
  guest_id?: string | null;
  field?: string | null;
  message: string;
}

interface UploadState {
  phase: "idle" | "working" | "error" | "done";
  errors: ApiValidationError[];
  warnings: string[];
  message: string | null;
  fileName: string | null;
}

const EMPTY: UploadState = {
  phase: "idle",
  errors: [],
  warnings: [],
  message: null,
  fileName: null,
};

/** "Guests sheet, row 4 (G003): email is missing." */
function describe(error: ApiValidationError): string {
  const where = [
    error.sheet ? `${error.sheet} sheet` : null,
    error.row !== null && error.row !== undefined ? `row ${error.row}` : null,
    error.guest_id ? `(${error.guest_id})` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return where ? `${where}: ${error.message}` : error.message;
}

export default function UploadCard() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<UploadState>(EMPTY);
  const [dragging, setDragging] = useState(false);

  const upload = useCallback(
    async (file: File) => {
      setState({
        phase: "working",
        errors: [],
        warnings: [],
        message: null,
        fileName: file.name,
      });

      try {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/events", {
          method: "POST",
          body: form,
        });

        let payload: Record<string, unknown> = {};
        try {
          payload = (await response.json()) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (response.ok && payload.ok === true) {
          setState({
            phase: "done",
            errors: [],
            warnings: Array.isArray(payload.warnings)
              ? (payload.warnings as string[])
              : [],
            message: `${payload.guests} invitations are on their way.`,
            fileName: file.name,
          });
          router.push(`/events/${String(payload.run_id)}`);
          return;
        }

        const errors = Array.isArray(payload.errors)
          ? (payload.errors as ApiValidationError[])
          : [
              {
                message:
                  typeof payload.error === "string"
                    ? payload.error
                    : `The upload failed (HTTP ${response.status}).`,
              },
            ];

        setState({
          phase: "error",
          errors,
          warnings: Array.isArray(payload.warnings)
            ? (payload.warnings as string[])
            : [],
          message: null,
          fileName: file.name,
        });
      } catch (error) {
        setState({
          phase: "error",
          errors: [
            {
              message:
                error instanceof Error
                  ? `The upload could not be sent: ${error.message}`
                  : "The upload could not be sent.",
            },
          ],
          warnings: [],
          message: null,
          fileName: file.name,
        });
      }
    },
    [router],
  );

  const onPick = useCallback(
    (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      void upload(file);
    },
    [upload],
  );

  const busy = state.phase === "working";

  return (
    <div className="stack">
      <div className="card">
        <h2 className="card__title serif">Upload the guest list</h2>
        <p className="card__sub">
          One .xlsx file with a <strong>Guests</strong> sheet and an{" "}
          <strong>Event</strong> sheet. Nothing is sent to anyone until the whole
          file has passed validation.
        </p>

        <div
          className={`dropzone${dragging ? " dropzone--active" : ""}`}
          role="button"
          tabIndex={0}
          aria-busy={busy}
          onClick={() => !busy && inputRef.current?.click()}
          onKeyDown={(e) => {
            if (busy) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy) onPick(e.dataTransfer.files);
          }}
        >
          <div className="dropzone__icon">
            {busy ? (
              <Loader2 size={30} className="spin" aria-hidden />
            ) : (
              <UploadCloud size={30} aria-hidden />
            )}
          </div>
          <div className="dropzone__title">
            {busy
              ? `Reading ${state.fileName ?? "your file"}...`
              : "Drag your .xlsx here, or choose a file"}
          </div>
          <div className="dropzone__hint">
            Up to 4 MB. The invitations go out the moment the file is accepted.
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              onPick(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        <div
          style={{
            marginTop: 16,
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <a
            className="btn btn--ghost btn--small"
            href="/BasilBrass_Input_Template.xlsx"
            download
          >
            <FileSpreadsheet size={17} aria-hidden />
            Download template
          </a>
          <span className="muted small">
            Final headcount is sent to the host only. The caterer is never
            contacted.
          </span>
        </div>
      </div>

      {state.phase === "error" && state.errors.length > 0 && (
        <div className="alert" role="alert">
          <p className="alert__title">
            <AlertTriangle size={18} aria-hidden />
            {state.errors.length === 1
              ? "This file was not processed - 1 problem found"
              : `This file was not processed - ${state.errors.length} problems found`}
          </p>
          <ul className="alert__list">
            {state.errors.map((error, index) => (
              <li key={index}>{describe(error)}</li>
            ))}
          </ul>
          <p className="small muted" style={{ marginBottom: 0, marginTop: 10 }}>
            No guest has been emailed. Correct the file and upload it again.
          </p>
        </div>
      )}

      {state.phase === "done" && (
        <div className="alert alert--basil" role="status">
          <p className="alert__title">
            <CheckCircle2 size={18} aria-hidden />
            {state.message}
          </p>
          <p className="small" style={{ margin: 0 }}>
            Opening the event dashboard...
          </p>
        </div>
      )}

      {state.warnings.length > 0 && (
        <div className="alert" role="status">
          <p className="alert__title">
            <AlertTriangle size={18} aria-hidden />
            Worth knowing
          </p>
          <ul className="alert__list">
            {state.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
