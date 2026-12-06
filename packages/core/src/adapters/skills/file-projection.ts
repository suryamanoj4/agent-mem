import { mkdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { SkillProjection } from "../../ports/skills.js";

export interface FileSkillProjectionOptions {
  /**
   * Directory used for archived skills. Defaults to a `.archive` directory
   * beside the active skill file.
   */
  readonly archiveDir?: string;
}

export class FileSkillProjection implements SkillProjection {
  constructor(private readonly options: FileSkillProjectionOptions = {}) {}

  async write(path: string, content: string): Promise<void> {
    const target = this.assertAbsolute(path);
    await mkdir(dirname(target), { recursive: true });
    const temporary = join(
      dirname(target),
      `.${basename(target)}.tmp-${process.pid}-${Date.now()}`,
    );
    await writeFile(temporary, content, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  async archive(path: string, content: string): Promise<string> {
    const target = this.assertAbsolute(path);
    const archiveDir = this.options.archiveDir ?? join(dirname(target), ".archive");
    await mkdir(archiveDir, { recursive: true });
    const archived = join(
      archiveDir,
      `${basename(dirname(target))}-${basename(target)}-${Date.now()}.archived`,
    );
    await writeFile(archived, content, { encoding: "utf8", mode: 0o600 });
    await unlink(target).catch((error: unknown) => {
      if (!isMissingFile(error)) {
        throw error;
      }
    });
    await removeEmptyDirectory(dirname(target));
    return archived;
  }

  async remove(path: string): Promise<void> {
    const target = this.assertAbsolute(path);
    await unlink(target).catch((error: unknown) => {
      if (!isMissingFile(error)) {
        throw error;
      }
    });
    await removeEmptyDirectory(dirname(target));
  }

  private assertAbsolute(path: string): string {
    if (!isAbsolute(path)) {
      throw new Error(`Managed skill path must be absolute: ${path}`);
    }
    return resolve(path);
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

function isNotEmptyDirectory(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOTEMPTY"
  );
}

async function removeEmptyDirectory(path: string): Promise<void> {
  await rmdir(path).catch((error: unknown) => {
    if (
      !isMissingFile(error) &&
      !isNotEmptyDirectory(error) &&
      !(
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { readonly code?: unknown }).code === "ENOTDIR"
      )
    ) {
      throw error;
    }
  });
}
