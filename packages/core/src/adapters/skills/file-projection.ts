import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { SkillProjection } from "../../ports/skills.js";

export interface FileSkillProjectionOptions {
  /**
   * Directory used for archived skills. Defaults to a `.archive` directory
   * beside the active skill file.
   */
  readonly archiveDir?: string;
  /**
   * Managed roots. When supplied, writes and removals must resolve inside one
   * of these directories, including after following symlinked parents.
   */
  readonly roots?: readonly string[];
}

export class FileSkillProjection implements SkillProjection {
  private readonly roots: readonly string[];

  constructor(private readonly options: FileSkillProjectionOptions = {}) {
    this.roots = [
      ...(options.roots ?? []),
      ...(options.archiveDir === undefined ? [] : [options.archiveDir]),
    ].map((root) => resolve(root));
  }

  async write(path: string, content: string): Promise<void> {
    const target = this.assertAbsolute(path);
    await mkdir(dirname(target), { recursive: true });
    await this.assertContained(target);
    const temporary = join(dirname(target), `.${basename(target)}.tmp-${randomUUID()}`);
    try {
      await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async archive(path: string, content: string): Promise<string> {
    const target = this.assertAbsolute(path);
    const archiveDir = this.options.archiveDir ?? join(dirname(target), ".archive");
    await mkdir(archiveDir, { recursive: true });
    const archived = join(
      archiveDir,
      `${basename(dirname(target))}-${basename(target)}-${randomUUID()}.archived`,
    );
    await this.assertContained(target);
    await this.assertContained(archived);
    await writeFile(archived, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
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
    await this.assertContained(target);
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
    const target = resolve(path);
    if (
      this.roots.length > 0 &&
      !this.roots.some((root) => target === root || target.startsWith(`${root}${sep}`))
    ) {
      throw new Error(`Managed skill path escapes its configured root: ${path}`);
    }
    return target;
  }

  private async assertContained(path: string): Promise<void> {
    if (this.roots.length === 0) {
      return;
    }
    const parent = dirname(path);
    for (const root of this.roots) {
      await mkdir(root, { recursive: true });
    }
    const realParent = await realpath(parent);
    for (const root of this.roots) {
      const realRoot = await realpath(root);
      if (realParent === realRoot || realParent.startsWith(`${realRoot}${sep}`)) {
        return;
      }
    }
    throw new Error(`Managed skill path escapes its configured root: ${path}`);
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
