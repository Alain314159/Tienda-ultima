<template>
  <component
    :is="comp"
    :style="{ width: sRem, height: sRem, flexShrink: 0, verticalAlign: 'middle', display: 'inline-block', color }"
  />
</template>

<script setup lang="ts">
/**
 * Wrapper global de iconos sobre @lucide/vue (componentes oficiales,
 * tree-shaken). La API pública no cambia: <icon name size color />, por lo
 * que ningún template necesita modificarse. Sustituye a icons.ts (paths SVG
 * copiados a mano inyectados con v-html).
 *
 * A-M3: el color va por estilo CSS (currentColor), no por la prop `color`
 * de Lucide: Lucide lo pone como atributo `stroke` del SVG y en los
 * atributos de presentación `var(--...)` no se resuelve, así que los
 * tokens del tema (var(--pri-txt), var(--mut)...) no funcionarían. Sin
 * `color`, Lucide usa stroke="currentColor". (El comentario vive aquí y
 * no en el template: un comentario HTML en el template se renderiza
 * como nodo y rompería el caso "nombre desconocido no dibuja nada".)
 */
import { computed } from 'vue';
import {
  Store,
  Home,
  ShoppingCart,
  ShoppingBag,
  Wallet,
  Tag,
  Package,
  BookOpen,
  DollarSign,
  ChartColumn,
  TrendingUp,
  Calendar,
  List,
  File,
  Check,
  X,
  Trash2,
  SquarePen,
  RefreshCw,
  Plus,
  Menu,
  Settings,
  Moon,
  Sun,
  Lock,
  Key,
  Download,
  Upload,
  CircleAlert,
  Diamond,
  ChevronDown,
  Share2,
  Search,
  Users,
  Contact,
  UserCog,
  CalendarClock,
  Clock,
  Cloud,
  Activity,
  CreditCard,
  Zap,
  Info,
  MapPin,
  Phone,
  MessageCircle,
  Receipt,
  Star,
  Undo2,
  ArrowLeftRight,
  Eye,
  Copy,
  type LucideIcon,
} from '@lucide/vue';

defineOptions({ name: 'AppIcon' });

const props = defineProps({
  name: { type: String, default: '' },
  size: { type: [Number, String], default: 22 },
  color: { type: String, default: 'var(--pri-txt)' },
});

/** Alias de la app → componente Lucide (mismos glifos que los paths anteriores). */
const ICONOS: Record<string, LucideIcon> = {
  store: Store,
  home: Home,
  cart: ShoppingCart,
  bag: ShoppingBag,
  wallet: Wallet,
  tag: Tag,
  package: Package,
  book: BookOpen,
  dollar: DollarSign,
  chart: ChartColumn,
  trend: TrendingUp,
  calendar: Calendar,
  list: List,
  file: File,
  check: Check,
  x: X,
  trash: Trash2,
  edit: SquarePen,
  refresh: RefreshCw,
  plus: Plus,
  menu: Menu,
  settings: Settings,
  moon: Moon,
  sun: Sun,
  lock: Lock,
  key: Key,
  download: Download,
  upload: Upload,
  alert: CircleAlert,
  diamond: Diamond,
  chevron: ChevronDown,
  share: Share2,
  search: Search,
  users: Users,
  contact: Contact,
  'user-cog': UserCog,
  'calendar-clock': CalendarClock,
  clock: Clock,
  cloud: Cloud,
  activity: Activity,
  'credit-card': CreditCard,
  zap: Zap,
  info: Info, // antes no existía en PATHS y renderizaba vacío
  'map-pin': MapPin,
  phone: Phone,
  'message-circle': MessageCircle,
  receipt: Receipt,
  star: Star,
  undo: Undo2,
  swap: ArrowLeftRight,
  eye: Eye,
  copy: Copy,
};

/* R3 P10: rem a px con la base de 16 px (styles.css). */
const sRem = computed(() => (parseInt(String(props.size)) || 22) / 16 + 'rem');
const comp = computed(() => ICONOS[props.name] || null);
</script>
