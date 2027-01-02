import type {Media} from "./types";
export function isShortSource(duration: number | undefined, expectedDuration?: number, live?: boolean): boolean;
export function expectedDuration(media: Media): number | undefined;
export const TOO_SHORT_MESSAGE: string;
