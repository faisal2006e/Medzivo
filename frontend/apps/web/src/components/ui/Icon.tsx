import {
  Barcode,
  Bell,
  BookText,
  Briefcase,
  Building,
  Calendar,
  ChartColumn,
  ChartLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleCheck,
  CircleSlash,
  ClipboardList,
  Clock,
  CreditCard,
  EllipsisVertical,
  Eye,
  FileChartColumn,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  Globe,
  HeartPulse,
  History,
  Image,
  Info,
  KeyRound,
  LayoutDashboard,
  List,
  Lock,
  Mail,
  MapPin,
  Menu,
  MessageSquareText,
  Minus,
  Pause,
  Pencil,
  Pill,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Signature,
  SlidersHorizontal,
  Smartphone,
  Star,
  Stethoscope,
  Trash,
  TriangleAlert,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  UserX,
  X,
  type LucideIcon,
} from 'lucide-react';

/**
 * The icon set: Lucide, and only Lucide, behind names that say what this product
 * means by each drawing. Outline, one line weight at every size, 16px beside text.
 *
 * Decorative by default: an icon repeats what the words beside it say. A control
 * whose only content is an icon carries its own accessible label.
 */
const ICONS = {
  dashboard: LayoutDashboard,
  patients: UserRound,
  chart: ChartColumn,
  trend: ChartLine,
  people: Users,
  staff: Briefcase,
  calendar: Calendar,
  settings: Settings,
  bell: Bell,
  close: X,
  plus: Plus,
  search: Search,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  chevronLeft: ChevronLeft,
  check: Check,
  checkCircle: CircleCheck,
  alert: TriangleAlert,
  info: Info,
  clock: Clock,
  edit: Pencil,
  trash: Trash,
  dots: EllipsisVertical,
  lock: Lock,
  refresh: RefreshCw,
  eye: Eye,
  file: FileText,
  image: Image,
  report: FileChartColumn,
  star: Star,
  // Same outline, filled: a toggled star has to read as ON from across a table.
  starFilled: Star,
  list: List,
  print: Printer,
  sliders: SlidersHorizontal,
  globe: Globe,
  book: BookText,
  mail: Mail,
  message: MessageSquareText,
  phone: Smartphone,
  building: Building,
  userCheck: UserCheck,
  userX: UserX,
  key: KeyRound,
  folder: Folder,
  folderOpen: FolderOpen,
  mapPin: MapPin,
  history: History,
  clipboardList: ClipboardList,
  barcode: Barcode,
  expandAll: ChevronsUpDown,
  ban: CircleSlash,
  stethoscope: Stethoscope,
  pill: Pill,
  flask: FlaskConical,
  pulse: HeartPulse,
  signature: Signature,
  creditCard: CreditCard,
  minus: Minus,
  pause: Pause,
  userPlus: UserPlus,
  shield: ShieldCheck,
  menu: Menu,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/**
 * Icons that mean a DIRECTION rather than a thing. In a right-to-left language
 * "next" points left, so these mirror; a calendar or a bell does not.
 */
const DIRECTIONAL = new Set<IconName>(['chevronRight', 'chevronLeft']);

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
}

export function Icon({ name, size = 16, className, strokeWidth = 1.5 }: IconProps) {
  const Glyph = ICONS[name];
  const classes = [DIRECTIONAL.has(name) ? 'rtl:-scale-x-100' : '', 'shrink-0', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      // The line stays 1.5px at every size: a small icon is not a thinner one.
      absoluteStrokeWidth
      className={classes}
      // Decorative by default: an icon that repeats its label is one more thing a
      // screen reader has to say. Icon-only controls label the control instead.
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      {...(name === 'starFilled' ? { fill: 'currentColor' } : {})}
    />
  );
}
