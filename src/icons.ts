import {
  Database, Filter, MapPin, Coins, KanbanSquare, ChartColumn, Milestone, Timer, GalleryHorizontal, Contrast, PanelTopDashed, BookMarked, Sigma, ChefHat, BriefcaseBusiness, ListChecks, CircleHelp, History, Rows3, BadgeDollarSign, UsersRound, Building2, Share2,
  Activity, Archive, Truck, ArrowLeftRight, CalendarClock, FolderPlus, CloudDownload, KeyRound, Languages, Webhook,
  AlignCenter, AlignLeft, AlignRight, ArrowLeft, Blocks, Bold, Braces, Check, ChevronDown, ChevronRight, ChevronUp, CircleUser, Code, CodeXml, Columns2, Copy, EllipsisVertical, ExternalLink, Eye, FileText, Files, Folder, FormInput, Globe, GripVertical,
  Heading, Heading1, Heading2, Heading3, Heading4, Image, Images, Info, Italic, LayoutDashboard, Link, List, ListOrdered, ListTree, LogOut, Mail, Menu, MessageCircleQuestion, MessageSquare, MessageSquarePlus, PencilLine, Minus, MousePointerClick, MoveVertical, Newspaper, Palette, PanelRight, PanelTop, PanelsTopLeft,
  Paperclip, Pilcrow, RemoveFormatting, TextInitial, Plug, Plus, Quote, RectangleHorizontal, Route, SearchCheck, Star, Redo2, Search, Settings, Shapes, ShieldCheck, Shuffle, SlidersHorizontal, Sparkles, Square, SquarePlay, Volume2, Calendar, Strikethrough, Table, Tag, Trash2, Underline, Undo2, Upload, Users, Wrench, X, Bell, Construction, Gauge, Inbox, KeySquare, Monitor, Moon, PanelLeft, Sun, Omega, Mic, Play,
} from 'lucide';

const ICONS = {
  database: Database, filter: Filter, map: MapPin, coins: Coins, board: KanbanSquare, chart: ChartColumn, timeline: Milestone, timer: Timer, carousel: GalleryHorizontal, compare: Contrast, tabs: PanelTopDashed, notes: BookMarked, math: Sigma, recipe: ChefHat, job: BriefcaseBusiness, poll: ListChecks, help: CircleHelp, history: History, rows: Rows3, price: BadgeDollarSign, team: UsersRound, logos: Building2, social: Share2,
  activity: Activity, archive: Archive, truck: Truck, bell: Bell, construction: Construction, gauge: Gauge, inbox: Inbox, api: KeySquare, monitor: Monitor, moon: Moon, sidebar: PanelLeft, sun: Sun, audio: Volume2, calendar: Calendar, transfer: ArrowLeftRight, 'folder-plus': FolderPlus, update: CloudDownload, clock: CalendarClock, key: KeyRound, languages: Languages, webhook: Webhook,
  'align-center': AlignCenter, 'align-left': AlignLeft, 'align-right': AlignRight, back: ArrowLeft, blocks: Blocks, bold: Bold, braces: Braces, check: Check, down: ChevronDown, right: ChevronRight, up: ChevronUp, user: CircleUser, code: Code, html: CodeXml, columns: Columns2, copy: Copy,
  more: EllipsisVertical, external: ExternalLink, eye: Eye, post: FileText, page: Files, folder: Folder, form: FormInput, globe: Globe, grip: GripVertical, heading: Heading, h1: Heading1, h2: Heading2, h3: Heading3, h4: Heading4, image: Image, gallery: Images, info: Info, italic: Italic, dashboard: LayoutDashboard,
  link: Link, list: List, ordered: ListOrdered, tree: ListTree, logout: LogOut, mail: Mail, menu: Menu, question: MessageCircleQuestion, comments: MessageSquare, note: MessageSquarePlus, suggest: PencilLine, line: Minus, button: MousePointerClick, spacer: MoveVertical, news: Newspaper, theme: Palette, panel: PanelRight, cover: PanelTop, widgets: PanelsTopLeft,
  file: Paperclip, paragraph: Pilcrow, plug: Plug, plus: Plus, quote: Quote, media: RectangleHorizontal, redo: Redo2, search: Search, settings: Settings, shapes: Shapes, shield: ShieldCheck, redirect: Shuffle, route: Route, seo: SearchCheck, star: Star, sliders: SlidersHorizontal, sparkles: Sparkles, group: Square, video: SquarePlay, strike: Strikethrough,
  mic: Mic, play: Play, sign: Omega, table: Table, tag: Tag, trash: Trash2, underline: Underline, clear: RemoveFormatting, markdown: TextInitial, undo: Undo2, upload: Upload, users: Users, wrench: Wrench, close: X,
};
export type IconName = keyof typeof ICONS;

/** SVG markup of an icon; unknown names fall back to a neutral one, so plugins may pass any string. */
export function icon(name: string, size = 18): string {
  const nodes = ICONS[name as IconName] ?? ICONS.plug;
  const body = nodes.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
