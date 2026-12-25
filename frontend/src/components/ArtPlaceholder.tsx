import { fileKind } from './DropsList';
import type { FileItem } from '../types';

/** What stands in for a picture: the file's type on soft grey. It shimmers while the picture is on its way and is still
 *  when there will be none. */
export default function ArtPlaceholder({ file, waiting, size = 26, label = true }: { file: FileItem; waiting: boolean; size?: number; /** Off where there is only room for the icon. */ label?: boolean }) {
  const { label: type, Icon } = fileKind(file);
  return <span aria-hidden="true" className={`vb-ph ${waiting ? 'vb-ph-wait' : ''}`}><span><Icon size={size} />{label && type}</span></span>;
}
