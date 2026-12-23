/**
 * One icon system for the whole app: Iconoir (MIT), drawn at a single stroke weight.
 * Exported under the names the components already used, so swapping the set is an
 * import change only. Every icon takes `size` (px) like before.
 */
import type { ComponentType, SVGProps } from 'react';
import * as I from 'iconoir-react';

type IconoirProps = SVGProps<SVGSVGElement> & { width?: number | string; height?: number | string };
export type IconProps = Omit<IconoirProps, 'width' | 'height'> & { size?: number | string };

const STROKE = 1.6;

function wrap(Icon: ComponentType<IconoirProps>) {
  const Wrapped = ({ size = 20, strokeWidth = STROKE, ...rest }: IconProps) => (
    <Icon width={size} height={size} strokeWidth={strokeWidth} aria-hidden="true" {...rest} />
  );
  return Wrapped;
}

/** Spinner drawn to match the icon stroke; spins with CSS, respects reduced motion. */
export const Loader = ({ size = 20, strokeWidth = STROKE, className = '', ...rest }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    aria-hidden="true"
    className={`vb-spin ${className}`}
    {...rest}
  >
    <circle cx="12" cy="12" r="9" opacity="0.18" />
    <path d="M21 12a9 9 0 0 0-9-9" />
  </svg>
);

export const Activity = wrap(I.Activity);
export const AlertTriangle = wrap(I.WarningTriangle);
export const Archive = wrap(I.Archive);
export const Transfers = wrap(I.DataTransferBoth);
export const ArrowLeft = wrap(I.ArrowLeft);
export const ArrowRight = wrap(I.ArrowRight);
export const ArrowUpDown = wrap(I.Sort);
export const AtSign = wrap(I.AtSign);
export const Bell = wrap(I.Bell);
export const Calendar = wrap(I.Calendar);
export const Check = wrap(I.Check);
export const CheckCheck = wrap(I.DoubleCheck);
export const CheckCircle = wrap(I.CheckCircle);
export const CheckCircle2 = wrap(I.CheckCircle);
export const CheckSquare = wrap(I.CheckSquare);
export const ChevronDown = wrap(I.NavArrowDown);
export const ChevronLeft = wrap(I.NavArrowLeft);
export const ChevronRight = wrap(I.NavArrowRight);
export const ChevronUp = wrap(I.NavArrowUp);
export const Clock = wrap(I.Clock);
export const Code = wrap(I.Code);
export const Compass = wrap(I.Compass);
export const Copy = wrap(I.Copy);
export const Cpu = wrap(I.Cpu);
export const Database = wrap(I.Database);
export const Download = wrap(I.Download);
export const ExternalLink = wrap(I.OpenNewWindow);
export const Eye = wrap(I.Eye);
export const EyeOff = wrap(I.EyeClosed);
export const File = wrap(I.Page);
export const FileText = wrap(I.JournalPage);
export const Film = wrap(I.MediaVideo);
export const FolderOpen = wrap(I.Folder);
export const FolderPlus = wrap(I.FolderPlus);
export const Gift = wrap(I.Gift);
export const Github = wrap(I.Github);
export const Globe = wrap(I.Globe);
export const HardDrive = wrap(I.HardDrive);
export const Home = wrap(I.HomeSimpleDoor);
export const Image = wrap(I.MediaImage);
export const Info = wrap(I.InfoCircle);
export const KeyRound = wrap(I.Key);
export const LayoutGrid = wrap(I.ViewGrid);
export const Link = wrap(I.Link);
export const List = wrap(I.List);
export const LinkIcon = Link;
export const Lock = wrap(I.Lock);
export const LogIn = wrap(I.LogIn);
export const LogOut = wrap(I.LogOut);
export const Mail = wrap(I.Mail);
export const MessageSquare = wrap(I.ChatBubble);
export const Moon = wrap(I.HalfMoon);
export const MoreHorizontal = wrap(I.MoreHoriz);
export const Music = wrap(I.MusicDoubleNote);
export const Pencil = wrap(I.EditPencil);
export const Phone = wrap(I.Phone);
export const Plus = wrap(I.Plus);
export const QrCode = wrap(I.QrCode);
export const Undo = wrap(I.Undo);
export const RefreshCw = wrap(I.Refresh);
export const Search = wrap(I.Search);
export const Send = wrap(I.Send);
export const Server = wrap(I.Server);
export const Settings = wrap(I.Settings);
export const Shield = wrap(I.Shield);
export const ShieldCheck = wrap(I.ShieldCheck);
export const Square = wrap(I.Square);
export const Star = wrap(I.Star);
export const Sun = wrap(I.SunLight);
export const Tag = wrap(I.Label);
export const Trash2 = wrap(I.Trash);
export const Unlink = wrap(I.LinkSlash);
export const Upload = wrap(I.Upload);
export const UploadCloud = wrap(I.CloudUpload);
export const User = wrap(I.User);
export const UserPlus = wrap(I.UserPlus);
export const Users = wrap(I.Group);
export const VolumeX = wrap(I.SoundOff);
export const X = wrap(I.Xmark);
export const XCircle = wrap(I.XmarkCircle);
export const Zap = wrap(I.Flash);

/** Drawn in the same stroke as the set (Iconoir has no folder-upload / folder-move glyphs). */
function drawn(paths: string[]) {
  const Drawn = ({ size = 20, strokeWidth = STROKE, ...rest }: IconProps) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
  return Drawn;
}
const FOLDER_D = 'M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2V18a2 2 0 01-2 2h-13a2 2 0 01-2-2z';
export const FolderUp = drawn([FOLDER_D, 'M12 16.5v-6M9.3 13L12 10.3 14.7 13']);
export const FolderMove = drawn([FOLDER_D, 'M9 14h6M13 11.5l2.5 2.5-2.5 2.5']);
export const Play = wrap(I.Play);
export const Pause = wrap(I.Pause);
export const Shuffle = wrap(I.Shuffle);
export const Repeat = wrap(I.Repeat);
export const ZoomIn = wrap(I.ZoomIn);
export const ZoomOut = wrap(I.ZoomOut);
// Phase 6: folder icons + organisation.
export const Briefcase = wrap(I.Suitcase);
export const GraduationCap = wrap(I.GraduationCap);
export const Camera = wrap(I.Camera);
export const Heart = wrap(I.Heart);
export const Plane = wrap(I.Airplane);
export const Book = wrap(I.Book);
export const Receipt = wrap(I.Cash);
export const Gamepad = wrap(I.Gamepad);
export const Bookmark = wrap(I.Bookmark);
export const Palette = wrap(I.Palette);
export const Weight = wrap(I.Weight);
export const Views = wrap(I.ViewGrid);
export const Duplicate = wrap(I.Copy);
