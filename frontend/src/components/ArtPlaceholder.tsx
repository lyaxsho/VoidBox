import { fileKind } from './DropsList';
import type { FileItem } from '../types';

/** What stands in for a picture: the file's type on soft grey. It shimmers while the picture is on its way and is still
 *  when there will be none. */
export default function ArtPlaceholder({ file, waiting, size = 26 }: { file: FileItem; waiting: boolean; size?: number }) {
  const { label, Icon } = fileKind(file);
  return <span aria-hidden="true" className={`vb-ph ${waiting ? 'vb-ph-wait' : ''}`}><span><Icon size={size} />{label}</span></span>;
}
