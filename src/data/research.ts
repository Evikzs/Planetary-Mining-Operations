/** The six branches of the research tree, in column order. */
export type Branch =
  'extraction' | 'processing' | 'logistics' | 'society' | 'finance' | 'exploration';

type OneToSeven = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** One of the 50 nodes: the branch's letter and its place in the design's table. */
export type NodeId =
  | `X${OneToSeven | 8 | 9 | 10}`
  | `P${OneToSeven | 8 | 9 | 10}`
  | `L${OneToSeven | 8 | 9}`
  | `S${OneToSeven | 8 | 9}`
  | `F${OneToSeven}`
  | `E${1 | 2 | 3 | 4 | 5}`;

/** The repeatable node a branch offers once all its nodes are done or licensed. */
export type RepeatId = 'X+' | 'P+' | 'L+' | 'S+' | 'F+' | 'E+';

export type ResearchId = NodeId | RepeatId;
