export interface State {
  [key: string]: any;
}

export interface Env {
  [key: string]: any;
}

export interface Props {
  [key: string]: any;
}

export function getProps(state: State, env: Env): Props;
export const Handlers: Record<string, (state: State, env: Env, ...args: any[]) => any>;
export function sm2Schedule(quality: number, repetitions: number, interval: number, ef: number): { interval: number; repetitions: number; ef: number };
export function daysSinceEpochLocal(nowMs?: number, timezoneOffsetMinutes?: number): number;
export function chooseLevelTurn(state: State, env: Env): { turn: any; nextIndex: number };
export function pickLevelQuizCard(state: State, env: Env, tagId: string): any;
export function getLevelChoices(state: State, scene: string, item: string): Array<{ label: string; priority: string }>;
export function episodeTags(episode: any, state: State): string[];
export function turnTagUrgency(state: State, env: Env, tagId: string): number;
export function tagHasDueCard(state: State, env: Env, tagId: string): boolean;
export function tagHasNewCard(state: State, env: Env, tagId: string): boolean;

export const POWER_UP_OBJECTS: Array<{ stance: string; id: string; name: string; title: string; color: string }>;
export function getContents(container: string | { id: string }, items: Array<{ id: string; location: string }> | Record<string, string>): any[];
export function getItemLocations(state: State): Record<string, string>;
export function getItemLocation(state: State, itemId: string): string | null;
export function levelObjects(state: State): Record<string, any>;
export function beta2ActionInfo(state: State, scene: string, item: string): any;
export function isB2Family(state: State): boolean;
export function startLevelState(state: State, episode: any): State;
export function drawPowerUpCount(rng?: () => number): number;
