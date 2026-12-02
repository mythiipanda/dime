import { mintObject, updateObject } from "./objects-client";
import type { ScenarioMove } from "./capsheet-fixture";
import type { MoveGroupsMap } from "./move-groups";

export type ScenarioWorkspacePayload = {
  team: string;
  season: string;
  moves: ScenarioMove[];
  groups?: MoveGroupsMap;
  evaluation_date?: string;
  surface?: "scenario_simulator";
};

export type ScenarioWorkspaceRef = {
  objectId: string;
  readToken: string | null;
};

type MintObject = typeof mintObject;
type UpdateObject = typeof updateObject;

export class ScenarioWorkspaceWriter {
  private current: ScenarioWorkspaceRef | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly mint: MintObject = mintObject,
    private readonly update: UpdateObject = updateObject,
  ) {}

  adopt(ref: ScenarioWorkspaceRef | null) {
    this.current = ref;
  }

  peek(): ScenarioWorkspaceRef | null {
    return this.current;
  }

  write(payload: ScenarioWorkspacePayload): Promise<ScenarioWorkspaceRef | null> {
    return this.enqueue(() => this.writeNow(payload));
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.chain.catch(() => {}).then(operation);
    this.chain = run.then(() => {}, () => {});
    return run;
  }

  private async writeNow(payload: ScenarioWorkspacePayload): Promise<ScenarioWorkspaceRef | null> {
    if (!payload.moves.length) {
      if (!this.current) return null;
      const archived = await this.update(this.current.objectId, { archived: true });
      if (!archived) throw new Error("archive failed");
      this.current = null;
      return null;
    }
    if (this.current) {
      const saved = await this.update(this.current.objectId, { payload });
      if (!saved) throw new Error("save failed");
      return this.current;
    }
    const created = await this.mint("cap_scenario", `${payload.team} multi-move scenario · ${payload.season}`, payload);
    this.current = { objectId: created.object_id, readToken: created.read_token };
    return this.current;
  }
}
