/**
 * Writes managed skill documents to their canonical location.
 *
 * The core decides *what* a skill is; the host or filesystem adapter decides
 * where it lives. External skills discovered by a host adapter must never be
 * passed to this port.
 */
export interface SkillProjection {
  write(path: string, content: string): Promise<void>;
  /**
   * Move an active skill out of the discoverable path and keep a copy for
   * recovery. Returns the path of the archived document.
   */
  archive(path: string, content: string): Promise<string>;
  /**
   * Permanently remove a managed skill file that has already been archived.
   * Missing files are ignored.
   */
  remove(path: string): Promise<void>;
}
