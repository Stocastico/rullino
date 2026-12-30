// The LUTs and images a document names, as plain data: a worker parses the document again, and the
// resolvers are functions, which cannot be posted to it.
import type { LinearImage } from './image';
import type { Lut } from './lut';
import type { ParseOptions } from './serialize';

export interface RefTables {
  readonly luts: Readonly<Record<string, Lut>>;
  readonly images: Readonly<Record<string, LinearImage>>;
}

type Resolvers = Pick<ParseOptions, 'resolveLut' | 'resolveImage'>;

/** `options` that also write down, in `tables`, what they resolve. */
export function recordTables<O extends Resolvers>(options: O): { options: O & Required<Resolvers>; tables: RefTables } {
  const tables = { luts: {} as Record<string, Lut>, images: {} as Record<string, LinearImage> };
  const record =
    <T>(resolve: ((ref: string) => T | undefined) | undefined, into: Record<string, T>) =>
    (ref: string) => {
      const found = resolve?.(ref);
      if (found) into[ref] = found;
      return found;
    };
  return { options: { ...options, resolveLut: record(options.resolveLut, tables.luts), resolveImage: record(options.resolveImage, tables.images) }, tables };
}

/** The resolvers that read `tables`. */
export const tableResolvers = ({ luts, images }: RefTables): Required<Resolvers> => ({ resolveLut: (ref) => luts[ref], resolveImage: (ref) => images[ref] });
