const BLOCKS = new Set(['DIV', 'P', 'LI', 'PRE', 'BLOCKQUOTE', 'UL', 'OL']);

/** Visible text of an element; emoji images become their alt text. */
export function readText(root: Node): string {
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? '';
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.hasAttribute('data-aichat')) return;
    if (node.tagName === 'BR') out += '\n';
    else if (node.tagName === 'IMG') out += node.getAttribute('alt') ?? '';
    else {
      const block = node !== root && BLOCKS.has(node.tagName);
      if (block && out && !out.endsWith('\n')) out += '\n';
      node.childNodes.forEach(walk);
      if (block && !out.endsWith('\n')) out += '\n';
    }
  };
  walk(root);
  return out.replace(/\0/g, '').replace(/[ ​]/g, ' ').trim();
}
