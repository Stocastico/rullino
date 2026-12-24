/** Creates an element with properties, an optional `part` and attributes (`aria`, by name), and children. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Omit<Partial<HTMLElementTagNameMap[K]>, 'part' | 'htmlFor'> & { part?: string; htmlFor?: string; attrs?: Readonly<Record<string, string>> } = {} as never,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { part, attrs, ...rest } = props;
  Object.assign(node, rest);
  if (part) node.setAttribute('part', part);
  for (const [k, v] of Object.entries(attrs ?? {})) node.setAttribute(k, v);
  node.append(...children);
  return node;
}
