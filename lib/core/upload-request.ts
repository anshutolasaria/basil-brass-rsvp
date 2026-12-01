/**
 * Getting the workbook out of an upload request.
 *
 * The brief says an automated script will post files here, and that it may
 * not call the field "file". So every file field is considered, a raw body
 * with no form wrapper works too, and nothing in here throws: a malformed
 * body comes back as a message the host can act on.
 */

export type ExtractedFile =
  | { buffer: Buffer; name: string }
  | { error: string };

export async function extractFile(request: Request): Promise<ExtractedFile> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      return {
        error: `The upload could not be read as a form: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }

    let candidate: File | null = null;
    for (const [, value] of form.entries()) {
      if (!(value instanceof File)) continue;
      // Any file will do, but a spreadsheet wins over a stray attachment.
      if (!candidate || /\.xlsx?$/i.test(value.name)) candidate = value;
    }

    if (!candidate) {
      return {
        error:
          "No file was attached to the upload. Send the .xlsx as multipart/form-data (the field may have any name; 'file' is the usual one).",
      };
    }

    try {
      const buffer = Buffer.from(await candidate.arrayBuffer());
      return { buffer, name: candidate.name || "upload.xlsx" };
    } catch (error) {
      return {
        error: `The attached file could not be read: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  }

  // A raw body, for a script that posts the bytes directly.
  let raw: Buffer;
  try {
    raw = Buffer.from(await request.arrayBuffer());
  } catch (error) {
    return {
      error: `The request body could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  if (raw.length === 0) {
    return {
      error:
        "No file was received. Send the .xlsx as multipart/form-data (field name 'file').",
    };
  }

  const disposition = request.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  let name = "upload.xlsx";
  if (match) {
    try {
      name = decodeURIComponent(match[1]);
    } catch {
      name = match[1];
    }
  }
  return { buffer: raw, name };
}
