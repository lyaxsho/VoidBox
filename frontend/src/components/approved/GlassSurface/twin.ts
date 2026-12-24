/** The mirror behind the glass is a picture of the page: it must not act, and must not keep what people type. */

/** Attributes that run code. */
export const isActive = (name: string) => /^on/i.test(name);

export function quietTwin(twin: Element) {
  for (const { name } of [...twin.attributes]) if (isActive(name)) twin.removeAttribute(name);
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
export const isField = (node: Node): node is Field => /^(INPUT|TEXTAREA|SELECT)$/.test((node as Element).tagName ?? '');

/** What a field looks like. A password is only ever its dots, and a hidden or file field shows nothing. */
export function copyField(from: Field, twin: Field) {
  const type = from.tagName === 'INPUT' ? (from as HTMLInputElement).type : '';
  if (type === 'hidden' || type === 'file' || type === 'password') twin.removeAttribute('value');
  if (type === 'hidden' || type === 'file') return;
  if (type === 'checkbox' || type === 'radio') {
    const box = from as HTMLInputElement;
    if ((twin as HTMLInputElement).checked !== box.checked) (twin as HTMLInputElement).checked = box.checked;
    return;
  }
  const value = type === 'password' ? '•'.repeat(from.value.length) : from.value;
  if (twin.value !== value) twin.value = value;
}
