import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Shield,
  HardDrive,
  Cpu,
  Database,
  Lock,
  Server,
  Activity,
  Info,
  ChevronRight,
  Zap,
  Globe,
  Settings,
  Mail,
  Github,
  Send,
  ExternalLink,
  Copy,
  Check,
  X,
  ArrowLeft,
  Bell,
  VolumeX,
  Phone,
  Gift,
  Music,
  UserPlus,
  CheckCircle,
  MessageSquare,
  Compass,
  Link,
  QrCode,
  FileText
} from './icons';

type Tab = 'privacy' | 'terms' | 'info' | 'contact';
type InfoTopic = 'architecture' | 'secure' | 'standard' | 'rate-limit';

interface StepInfo {
  title: string;
  tech: string;
  details: string;
  stat?: string;
}

interface NodeInfo {
  id: string;
  title: string;
  tech: string;
  icon: 'client' | 'backend' | 'db' | 'worker' | 'telegram' | 'bot' | 'limiter';
}

interface TopicContent {
  title: string;
  description: string;
  nodes: NodeInfo[];
  steps: StepInfo[];
}

const infoTopics = [
  { id: 'architecture', title: 'System Overview', icon: <Server size={16} />, desc: 'End-to-end data flow' },
  { id: 'secure', title: 'Secure Upload', icon: <Shield size={16} />, desc: 'MTProto private storage' },
  { id: 'standard', title: 'Standard Upload', icon: <HardDrive size={16} />, desc: 'Shared Telegram storage' },
  { id: 'rate-limit', title: 'Performance Limits', icon: <Activity size={16} />, desc: 'Rate limiting & stability' }
] as const;

const topicData: Record<InfoTopic, TopicContent> = {
  architecture: {
    title: 'System Architecture Overview',
    description: 'VoidBox acts as a high-performance web interface on top of Telegram cloud infrastructure, routing metadata through PostgreSQL and secure operations through worker threads.',
    nodes: [
      { id: 'client', title: 'React Client', tech: 'Vite / Tailwind / Framer', icon: 'client' },
      { id: 'backend', title: 'Backend API', tech: 'Node.js / Express', icon: 'backend' },
      { id: 'db', title: 'Database', tech: 'PostgreSQL', icon: 'db' },
      { id: 'worker', title: 'Worker Threads', tech: 'Crypto Offload', icon: 'worker' },
      { id: 'telegram', title: 'Telegram Cloud', tech: 'File Storage', icon: 'telegram' }
    ],
    steps: [
      {
        title: 'User Interface Interactions',
        tech: 'Vite + React SPA',
        details: 'The frontend app provides drag-and-drop file ingestion, a concurrent upload queue, paste-to-upload handlers, and media preview stream wrappers.',
        stat: 'Client-Side Routing'
      },
      {
        title: 'API Gateway Routing',
        tech: 'Express Server',
        details: 'The backend handles authentication, issues upload pre-allocations, tracks upload state via temporary IDs, and verifies access tokens.',
        stat: 'Express REST Endpoints'
      },
      {
        title: 'Session & Metadata Persistence',
        tech: 'PostgreSQL DB',
        details: 'User accounts, file slugs, linked Telegram account sessions (AES-encrypted at rest), and rate limit configurations are stored here.',
        stat: 'Row-level access controls'
      },
      {
        title: 'Node.js Worker Delegation',
        tech: 'Worker Threads API',
        details: 'To prevent blocking Node\'s single-threaded event loop, all secure MTProto AES-IGE uploads are offloaded to dedicated OS-level threads.',
        stat: '1 Worker per Upload'
      },
      {
        title: 'Telegram Storage Endpoint',
        tech: 'Telegram Datacenters',
        details: 'The final destination. Secure uploads go to a private user channel; standard uploads go to a shared Bot channel. Speed limiters are applied for large files.',
        stat: 'Up to 8 GB per upload, stored in parts of up to 2 GB'
      }
    ]
  },
  secure: {
    title: 'Secure Upload Workflow',
    description: 'Secure uploads establish a direct MTProto tunnel to your Telegram channel (VoidBox Drive). Files are encrypted with AES-256-IGE in worker threads, ensuring the server never holds your plaintext.',
    nodes: [
      { id: 'client', title: 'React Client', tech: 'Drag-and-Drop Ingestion', icon: 'client' },
      { id: 'backend', title: 'Backend Router', tech: 'Session Retrieval', icon: 'backend' },
      { id: 'worker', title: 'Worker Thread', tech: 'MTProto Cryptography', icon: 'worker' },
      { id: 'telegram', title: 'Private Channel', tech: 'VoidBox Drive', icon: 'telegram' }
    ],
    steps: [
      {
        title: 'Initial Chunk Ingestion',
        tech: 'Vite Frontend',
        details: 'The user drags a file in. The client requests a secure upload. The frontend establishes an upload-progress connection with the server.',
        stat: 'Instant Ingestion'
      },
      {
        title: 'Session Retrieval & Offload',
        tech: 'Node.js Backend',
        details: 'The backend fetches the user\'s encrypted Telegram session string from PostgreSQL, decrypts it in memory, and spawns an independent Worker Thread.',
        stat: 'In-Memory Decryption'
      },
      {
        title: 'AES-256 IGE Encryption',
        tech: 'Worker Thread + GramJS',
        details: 'The worker thread logs in via GramJS using the decrypted session. It reads the file chunks, encrypting them in-memory using AES-256-IGE. The main thread remains responsive.',
        stat: 'Dedicated OS Thread'
      },
      {
        title: 'Direct Private Channel Storage',
        tech: 'Telegram MTProto',
        details: 'Encrypted chunks are uploaded via TCP obfuscated sockets. Telegram stores the files in the user\'s personal \'VoidBox Drive\' channel. The backend logs the final file ID.',
        stat: 'No Plaintext stored on Disk'
      }
    ]
  },
  standard: {
    title: 'Standard Upload Workflow',
    description: 'Standard uploads use a shared, hidden Telegram channel managed by the VoidBox Bot API. Since Telegram Bot downloads are restricted, files are split into small 19MB parts.',
    nodes: [
      { id: 'client', title: 'React Client', tech: 'Chunk Streamer', icon: 'client' },
      { id: 'backend', title: 'Backend API', tech: 'Split & Router', icon: 'backend' },
      { id: 'bot', title: 'Telegram Bot API', tech: 'Shared Bot Token', icon: 'bot' },
      { id: 'telegram', title: 'Shared Channel', tech: 'VoidBox Shared Storage', icon: 'telegram' }
    ],
    steps: [
      {
        title: '19MB Chunk Splitting',
        tech: 'React & Axios Streamer',
        details: 'The browser streams the file in pieces. Because Telegram Bot API getFile has a 20MB limit for bot downloads, the system splits standard uploads into 19MB parts.',
        stat: '19MB Chunk Size'
      },
      {
        title: 'Queue Injection',
        tech: 'standardUploadQueue',
        details: 'To protect the server from memory exhaustion and stay within Telegram API rate limits, files enter a first-in-first-out bot queue that processes uploads sequentially.',
        stat: 'Sequential Queueing'
      },
      {
        title: 'Bot API Upload',
        tech: 'Telegraf / HTTP Client',
        details: 'The backend uses the global Telegram Bot Token to send chunks to the hidden VoidBox Shared Telegram Channel.',
        stat: 'Bot API Connection'
      },
      {
        title: 'Database Slug Binding',
        tech: 'PostgreSQL DB',
        details: 'Each chunk\'s Telegram file ID is logged. When a user requests a download, the backend retrieves all chunks from the Bot API, stitches them, and streams them as a single file.',
        stat: 'On-the-fly stitching'
      }
    ]
  },
  'rate-limit': {
    title: 'Rate Limiting & CPU Protection',
    description: 'To run smoothly on a 1-vCPU Fly.io backend instance, VoidBox employs token-bucket limits, staggered worker boots, and event-loop cooperative breathing.',
    nodes: [
      { id: 'backend', title: 'API Gateway', tech: 'File Size Gatekeeper', icon: 'backend' },
      { id: 'limiter', title: 'Rate Limiter', tech: 'Token Bucket', icon: 'limiter' },
      { id: 'worker', title: 'Staggered Workers', tech: 'CPU Management', icon: 'worker' }
    ],
    steps: [
      {
        title: 'Size Gatekeeping',
        tech: 'Upload Router',
        details: 'When an upload starts, its size is checked. Files under 500MB bypass the throttle. Files exceeding 500MB are flagged for throttling to protect resources.',
        stat: '500MB Threshold'
      },
      {
        title: 'Token Bucket Rate Limiter',
        tech: 'RateLimiter Class',
        details: 'Large uploads are throttled to a target speed of 3 MB/s. The limiter computes bytes sent vs elapsed time, inserting tiny sleeps when the transfer gets ahead.',
        stat: '3 MB/s Throttling'
      },
      {
        title: 'Staggered Worker Thread Boots',
        tech: 'Upload Scheduling',
        details: 'Multiple concurrent uploads spawn worker threads staggered by 350ms. This prevents multiple threads from performing peak BigInt & AES calculations at the exact same instant.',
        stat: '350ms Stagger Delay'
      },
      {
        title: 'Cooperative Event Loop Breathing',
        tech: 'setTimeout(..., 10) Sleep',
        details: 'Between uploading chunks, workers trigger a 10ms sleep. This yields CPU control back to Node\'s main event loop, allowing health checks and CORS preflights to execute instantly.',
        stat: '10ms Loop Breathing'
      }
    ]
  }
};

const getIcon = (type: string, active: boolean) => {
  const color = active ? 'text-neutral-500 dark:text-neutral-400' : 'text-neutral-500 dark:text-neutral-400';
  switch (type) {
    case 'client':
      return <HardDrive className={color} size={18} />;
    case 'backend':
      return <Server className={color} size={18} />;
    case 'db':
      return <Database className={color} size={18} />;
    case 'worker':
      return <Cpu className={color} size={18} />;
    case 'telegram':
      return <Lock className={color} size={18} />;
    case 'bot':
      return <Globe className={color} size={18} />;
    case 'limiter':
      return <Settings className={color} size={18} />;
    default:
      return <Info className={color} size={18} />;
  }
};

const FlowArrow = ({ active }: { active: boolean }) => {
  return (
    <div className="flex items-center justify-center my-1 md:my-0 md:mx-1 shrink-0">
      {/* Mobile arrow */}
      <div className="md:hidden flex flex-col items-center py-1">
        <svg width="18" height="24" viewBox="0 0 18 24" className="text-neutral-300 dark:text-neutral-800">
          <path
            d="M9 2V22M9 22L4 17M9 22L14 17"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {active && (
            <motion.circle
              cx="9"
              r="3.5"
              fill="rgb(16, 185, 129)"
              animate={{ cy: [2, 22] }}
              transition={{ repeat: Infinity, duration: 1.2, ease: "linear" }}
            />
          )}
        </svg>
      </div>
      {/* Desktop arrow */}
      <div className="hidden md:block">
        <svg width="32" height="18" viewBox="0 0 32 18" className="text-neutral-300 dark:text-neutral-800">
          <path
            d="M2 9H30M30 9L23 4M30 9L23 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {active && (
            <motion.circle
              cy="9"
              r="3.5"
              fill="rgb(16, 185, 129)"
              animate={{ cx: [2, 30] }}
              transition={{ repeat: Infinity, duration: 1.2, ease: "linear" }}
            />
          )}
        </svg>
      </div>
    </div>
  );
};

const NodeCard = ({ title, tech, icon, active, onClick }: { title: string; tech: string; icon: React.ReactNode; active: boolean; onClick?: () => void }) => {
  return (
    <div
      onClick={onClick}
      className={`cursor-pointer flex flex-col p-3 rounded-xl border transition-all duration-300 text-left select-none relative w-full md:w-36 shrink-0 ${
        active
          ? 'bg-neutral-500/10 border-neutral-500 shadow-[0_0_12px_rgba(16,185,129,0.15)] dark:bg-neutral-500/5'
          : 'bg-white dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800/80 hover:border-neutral-400 dark:hover:border-neutral-700'
      }`}
    >
      <div className="flex items-center gap-2.5 mb-1.5">
        <div className={`p-1.5 rounded-lg shrink-0 ${active ? 'bg-neutral-500 text-white' : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-500 dark:text-neutral-400'}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <h4 className="font-semibold text-xs text-neutral-900 dark:text-white leading-snug truncate">{title}</h4>
          <span className="text-[9px] text-neutral-400 dark:text-neutral-500 block truncate">{tech}</span>
        </div>
      </div>
      {active && (
        <span className="absolute top-1.5 right-1.5 flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-neutral-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-neutral-500"></span>
        </span>
      )}
    </div>
  );
};

const PoliciesPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('privacy');
  const [activeTopic, setActiveTopic] = useState<InfoTopic>('architecture');
  const [activeStep, setActiveStep] = useState<number>(0);
  const [activeModal, setActiveModal] = useState<'github' | 'telegram' | 'email' | 'portfolio' | null>(null);
  const [copied, setCopied] = useState(false);

  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeModal) {
      // Capture last focused element
      lastFocusedRef.current = document.activeElement as HTMLElement | null;

      // Handle ESC key and focus trapping
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setActiveModal(null);
          return;
        }

        if (e.key === 'Tab' && modalRef.current) {
          const focusableElements = modalRef.current.querySelectorAll(
            'a[href], area[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), iframe, object, embed, [tabindex="0"], [contenteditable]'
          );
          if (focusableElements.length === 0) return;

          const firstEl = focusableElements[0] as HTMLElement;
          const lastEl = focusableElements[focusableElements.length - 1] as HTMLElement;

          if (e.shiftKey) {
            // Shift + Tab
            if (document.activeElement === firstEl) {
              lastEl.focus();
              e.preventDefault();
            }
          } else {
            // Tab
            if (document.activeElement === lastEl) {
              firstEl.focus();
              e.preventDefault();
            }
          }
        }
      };

      window.addEventListener('keydown', handleKeyDown);

      // Focus first element or container
      setTimeout(() => {
        if (modalRef.current) {
          const focusable = modalRef.current.querySelectorAll(
            'a[href], area[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), iframe, object, embed, [tabindex="0"], [contenteditable]'
          );
          if (focusable.length > 0) {
            (focusable[0] as HTMLElement).focus();
          } else {
            modalRef.current.focus();
          }
        }
      }, 50);

      return () => {
        window.removeEventListener('keydown', handleKeyDown);
        if (lastFocusedRef.current) {
          lastFocusedRef.current.focus();
        }
      };
    }
  }, [activeModal]);

  // Telegram Mock UI States
  const [tgMuted, setTgMuted] = useState(false);
  const [tgPlayingMusic, setTgPlayingMusic] = useState(false);
  const [tgContactAdded, setTgContactAdded] = useState(false);
  const [tgActivePill, setTgActivePill] = useState<'posts' | 'gifts' | 'links' | 'groups'>('posts');
  const [tgShowQrCode, setTgShowQrCode] = useState(false);
  const [tgActiveStoryIndex, setTgActiveStoryIndex] = useState<number | null>(null);
  const [tgToast, setTgToast] = useState<string | null>(null);
  const [tgPfpExpanded, setTgPfpExpanded] = useState(false);

  // Audio Playback
  const [audio] = useState(() => new Audio('/AUTOTUNED LOVE.mp3'));
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);

  React.useEffect(() => {
    const updateTime = () => {
      setAudioCurrentTime(audio.currentTime);
      if (audio.duration) {
        setAudioProgress((audio.currentTime / audio.duration) * 100);
      }
    };
    const updateDuration = () => {
      setAudioDuration(audio.duration || 0);
    };
    const handleEnded = () => {
      setTgPlayingMusic(false);
      setAudioProgress(0);
      setAudioCurrentTime(0);
    };

    audio.addEventListener('timeupdate', updateTime);
    audio.addEventListener('loadedmetadata', updateDuration);
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.removeEventListener('timeupdate', updateTime);
      audio.removeEventListener('loadedmetadata', updateDuration);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [audio]);

  React.useEffect(() => {
    if (activeModal !== 'telegram') {
      audio.pause();
      setTgPlayingMusic(false);
    }
  }, [activeModal, audio]);

  React.useEffect(() => {
    if (tgPlayingMusic) {
      audio.play().catch(err => {
        console.error("Audio play failed:", err);
        setTgPlayingMusic(false);
      });
    } else {
      audio.pause();
    }
  }, [tgPlayingMusic, audio]);

  React.useEffect(() => {
    return () => {
      audio.pause();
      audio.src = '';
      try {
        audio.load();
      } catch (e) {
        // ignore load errors
      }
      setTgPlayingMusic(false);
    };
  }, []);

  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!audioDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const percentage = clickX / rect.width;
    const newTime = percentage * audioDuration;
    audio.currentTime = newTime;
    setAudioCurrentTime(newTime);
    setAudioProgress(percentage * 100);
  };

  const formatTime = (time: number) => {
    if (isNaN(time)) return '0:00';
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  };

  const handleTopicChange = (topic: InfoTopic) => {
    setActiveTopic(topic);
    setActiveStep(0);
  };

  const copyEmail = () => {
    navigator.clipboard.writeText('contact@lyaxsh.com');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const triggerTgToast = (msg: string) => {
    setTgToast(msg);
    setTimeout(() => setTgToast(null), 2500);
  };

  const currentTopic = topicData[activeTopic];

  return (
    <div className="min-h-screen px-5 sm:px-8 xl:px-12 py-8 xl:py-10 text-black dark:text-white">
      <div className="max-w-[1180px] mx-auto">
        <header className="flex flex-col gap-2 mb-7">
          <span className="text-[16px] text-black/70 dark:text-white/75">About VoidBox</span>
          <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">How it works, in plain words.</h1>
          <p className="text-[16px] text-black/55 dark:text-white/55 max-w-[560px]">Privacy, terms, how your files travel, and how to reach us.</p>
        </header>

        <div role="tablist" aria-label="About sections" className="flex flex-wrap gap-2 mb-9 pb-5 border-b border-black/[0.07] dark:border-white/[0.08]"
          onKeyDown={(e) => {
            const order: Tab[] = ['privacy', 'terms', 'info', 'contact'];
            const i = order.indexOf(activeTab);
            const next = e.key === 'ArrowRight' ? order[(i + 1) % order.length] : e.key === 'ArrowLeft' ? order[(i + order.length - 1) % order.length] : e.key === 'Home' ? order[0] : e.key === 'End' ? order[order.length - 1] : null;
            if (!next) return;
            e.preventDefault();
            setActiveTab(next);
            (e.currentTarget.querySelector(`[data-tab="${next}"]`) as HTMLElement | null)?.focus();
          }}>
          {([
            { id: 'privacy', label: 'Privacy', Icon: Shield },
            { id: 'terms', label: 'Terms', Icon: FileText },
            { id: 'info', label: 'How it works', Icon: Zap },
            { id: 'contact', label: 'Contact', Icon: Mail },
          ] as const).map(({ id, label, Icon }) => {
            const on = activeTab === id;
            return (
              <button key={id} type="button" role="tab" data-tab={id} aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => setActiveTab(id)}
                className={`h-[38px] px-[15px] rounded-full border text-[13.5px] whitespace-nowrap inline-flex items-center gap-2 transition-colors ${on
                  ? 'border-[#cfc9ff]/50 bg-gradient-to-b from-[#cfc9ff]/[0.22] to-[#cfc9ff]/[0.06] text-black dark:text-white'
                  : 'border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] text-black/75 dark:text-white/75 hover:text-black dark:hover:text-white'}`}>
                <Icon size={14} />{label}
              </button>
            );
          })}
        </div>

        {activeTab === 'privacy' && (
          <div className="text-neutral-700 dark:text-neutral-300 space-y-6 max-w-4xl">
            <section className="space-y-4">
              <h2 className="font-serif font-normal text-[32px] leading-[1.1] tracking-[-0.02em] text-neutral-900 dark:text-white">Privacy Policy</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-500">Last updated: May 2026</p>
              
              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">1. Information Collection & Storage Mechanisms</h3>
              <p>
                VoidBox is built on a minimal-data philosophy. We collect only what is strictly necessary to run the storage gateway service:
              </p>
              <ul className="list-disc list-inside space-y-2 pl-4 text-sm">
                <li>
                  <strong className="text-neutral-900 dark:text-white">Account Details:</strong> Hashed credentials (email and bcrypt password hashes) to authenticate sessions.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-white">Encrypted Telegram Sessions:</strong> If you link a Telegram account for Secure Uploads, your session token is encrypted using AES-256-GCM via a hardware-grade environment key and stored in our secure PostgreSQL database. Decrypted keys exist purely in-memory inside independent OS-level worker threads.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-white">File Metadata:</strong> We store the name, file size, mime type, and unique URL slug of all uploads, along with Telegram message IDs required to request download streams.
                </li>
              </ul>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">2. Standard vs. Secure Upload Data Isolation</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 my-4">
                <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/20">
                  <h4 className="font-semibold text-sm text-neutral-950 dark:text-white mb-1.5 flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-neutral-500" />
                    Standard Upload
                  </h4>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    Files are split into 19MB chunks and uploaded to a shared VoidBox Telegram storage channel using the system Telegram Bot. While you do not need to link an account, file chunks are processed through shared Bot infrastructure.
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-neutral-500/20 dark:border-neutral-500/10 bg-neutral-500/5">
                  <h4 className="font-semibold text-sm text-neutral-700 dark:text-neutral-400 mb-1.5 flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-neutral-500 animate-pulse" />
                    Secure Upload
                  </h4>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    Files are encrypted via MTProto client-side protocols (AES-256-IGE) in dedicated worker threads and uploaded into your private, linked Telegram channel (<code className="text-neutral-600 dark:text-neutral-400 font-mono">VoidBox Drive</code>). Files pass through VoidBox’s server on the way; the temporary copy is deleted once the upload to Telegram finishes.
                  </p>
                </div>
              </div>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">3. Cryptographic Transmission & Safety</h3>
              <p>
                All secure uploads bypass standard web APIs. Cryptographic tasks (BigInt, prime verification, AES-IGE) are offloaded to dedicated OS worker threads to guarantee isolated processing environments. Transit security is enforced by Telegram's native MTProto protocol layers.
              </p>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">4. Data Retention and Automatic Expiry</h3>
              <p>
                Metadata records and chunks are preserved permanently unless deleted manually by the user or cleaned up by optional expiry triggers (ranging from 15 minutes up to 30 days) selected during upload creation. Expiry timers are strictly enforced on backend database cron processes, which purge database slugs and delete associated message blocks from Telegram channels.
              </p>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">5. Sharing and Access</h3>
              <p>
                Every drop has its own access setting, chosen by its owner and independent of where it is stored. <strong className="text-neutral-900 dark:text-white">Restricted</strong> drops open only for the owner and the people they added by email (those people sign in with that email). <strong className="text-neutral-900 dark:text-white">Anyone with the link</strong> drops open for anyone who has the link, without an account. When you share a Secure drop, VoidBox’s server reads it from your Telegram channel with your linked session and relays it to the people you allowed. Removing a person or switching back to Restricted ends their access immediately; unlinking Telegram stops shared Secure drops from opening.
              </p>

              <h3 className="text-lg font-semibold text-neutral-950 dark:text-white pt-2">6. User Rights</h3>
              <p>
                You retain complete governance over your metadata. Unlinking your Telegram account instantly purges the corresponding encrypted session credentials from VoidBox databases. Manual deletion of a file slug initiates immediate cleanup signals to both our Postgres indexes and Telegram cloud storage.
              </p>
            </section>
          </div>
        )}

        {activeTab === 'terms' && (
          <div className="text-neutral-700 dark:text-neutral-300 space-y-6 max-w-4xl">
            <section className="space-y-4">
              <h2 className="font-serif font-normal text-[32px] leading-[1.1] tracking-[-0.02em] text-neutral-900 dark:text-white">Terms of Use</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-500">Last updated: May 2026</p>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">1. Gateway Usage & System Limits</h3>
              <p>
                VoidBox acts as a client dashboard for Telegram storage endpoints. In using this gateway, you agree to comply with all applicable hardware constraints:
              </p>
              <ul className="list-disc list-inside space-y-1.5 pl-4 text-sm">
                <li>
                  <strong className="text-neutral-900 dark:text-white">Size Thresholds:</strong> Uploads are limited to <strong className="text-neutral-900 dark:text-white">8 GB per file</strong> in both modes. Telegram accepts at most 2 GB per file (4 GB with Telegram Premium), so larger files are stored as several parts and joined again when you download them.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-white">Bandwidth Throttling:</strong> To ensure server event loop responsiveness, files larger than <strong className="text-neutral-900 dark:text-white">500MB</strong> are automatically rate-limited to a maximum speed of <strong className="text-neutral-900 dark:text-white">3 MB/s</strong>.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-white">Concurrent Streams:</strong> Parallel secure uploads are staggered by 350ms to manage peak CPU load.
                </li>
              </ul>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">2. Acceptable Use Policy</h3>
              <p>
                You are prohibited from using the gateway to:
              </p>
              <ul className="list-disc list-inside space-y-1.5 pl-4 text-sm">
                <li>Distribute viruses, malware, trojans, or scripts that damage client systems.</li>
                <li>Automate uploads using tools, scripts, or proxies designed to bypass the 3 MB/s token-bucket limiter or overwhelm backend load balancers.</li>
                <li>Upload copyrighted material without authorization, or store contents violating general platform standards.</li>
              </ul>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">3. Third-Party Infrastructure Disclaimer</h3>
              <p>
                Because files are committed directly to Telegram cloud storage:
              </p>
              <ul className="list-disc list-inside space-y-1.5 pl-4 text-sm">
                <li>VoidBox is not liable for data loss arising from Telegram account suspensions, blockages, or service downtime.</li>
                <li>Users are responsible for ensuring their personal Telegram account credentials and private session strings remain secure.</li>
                <li>VoidBox is not responsible for files removed by Telegram safety bots or copyright administrators.</li>
              </ul>

              <h3 className="text-lg font-semibold text-neutral-900 dark:text-white pt-2">4. Disruption & Outages</h3>
              <p>
                VoidBox is provided on an "as is" basis. While we optimize backend execution using worker threads, we offer no warranties regarding service availability, speeds, and performance metrics, which fluctuate based on network load and platform limits.
              </p>
            </section>
          </div>
        )}

        {activeTab === 'info' && (
          <div className="space-y-6">
            {/* Topic pills sub-navigation */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {infoTopics.map(topic => (
                <button
                  key={topic.id}
                  onClick={() => handleTopicChange(topic.id)}
                  className={`p-3.5 rounded-xl border text-left transition-all relative overflow-hidden flex flex-col justify-between ${
                    activeTopic === topic.id
                      ? 'bg-neutral-500/10 dark:bg-neutral-500/5 border-neutral-500/50 shadow-sm'
                      : 'bg-white dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800/80 hover:bg-neutral-50 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className={activeTopic === topic.id ? 'text-neutral-500 dark:text-neutral-400' : 'text-neutral-400 dark:text-neutral-500'}>
                      {topic.icon}
                    </span>
                    <span className="font-semibold text-xs text-neutral-900 dark:text-white truncate">{topic.title}</span>
                  </div>
                  <span className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">{topic.desc}</span>
                  {activeTopic === topic.id && (
                    <motion.div
                      layoutId="activeTopicBorder"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-neutral-500"
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                </button>
              ))}
            </div>

            {/* Title & Description */}
            <div className="p-5 rounded-2xl bg-neutral-50/50 dark:bg-neutral-900/10 border border-neutral-200/50 dark:border-neutral-800/50">
              <h3 className="text-xl font-semibold text-neutral-900 dark:text-white mb-1.5 flex items-center gap-2">
                {infoTopics.find(t => t.id === activeTopic)?.icon}
                {currentTopic.title}
              </h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-4xl leading-relaxed">
                {currentTopic.description}
              </p>
            </div>

            {/* Core Interactive Layout: Diagram + Step walkthrough */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              
              {/* Stepper (Left column / 1/3) */}
              <div className="space-y-3 lg:col-span-1">
                <h4 className="text-xs font-bold text-neutral-400 dark:text-neutral-500 tracking-wider uppercase mb-1">
                  Walkthrough Steps
                </h4>
                <div className="space-y-2">
                  {currentTopic.steps.map((step, idx) => (
                    <button
                      key={idx}
                      onClick={() => setActiveStep(idx)}
                      className={`w-full p-4 rounded-xl border text-left transition-all duration-300 flex items-start gap-3 relative ${
                        activeStep === idx
                          ? 'bg-neutral-500/10 dark:bg-neutral-500/5 border-neutral-500/40 shadow-sm'
                          : 'bg-white dark:bg-neutral-950 border-neutral-100 dark:border-neutral-800/50 hover:bg-neutral-50 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className={`font-mono text-xs font-bold shrink-0 mt-0.5 ${activeStep === idx ? 'text-neutral-500' : 'text-neutral-400 dark:text-neutral-500'}`}>
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-neutral-900 dark:text-white leading-tight mb-0.5">
                          {step.title}
                        </div>
                        <span className="text-[10px] text-neutral-400 dark:text-neutral-500 bg-neutral-100 dark:bg-neutral-900 px-1.5 py-0.5 rounded font-mono">
                          {step.tech}
                        </span>
                      </div>
                      {activeStep === idx && (
                        <ChevronRight className="ml-auto text-neutral-500 shrink-0 self-center" size={16} />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Diagram + Details (Right column / 2/3) */}
              <div className="lg:col-span-2 space-y-6">
                
                {/* Diagram card */}
                <div className="p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/20">
                  <h4 className="text-xs font-bold text-neutral-400 dark:text-neutral-500 tracking-wider uppercase mb-5">
                    Data Flow Visualizer
                  </h4>

                  {/* Nodes Flex Chain */}
                  <div className="flex flex-col md:flex-row md:items-center justify-center gap-1.5 py-4 overflow-x-auto min-h-[140px]">
                    {currentTopic.nodes.map((node, idx) => {
                      const isNodeActive = activeStep === idx;
                      return (
                        <React.Fragment key={node.id}>
                          <NodeCard
                            title={node.title}
                            tech={node.tech}
                            icon={getIcon(node.icon, isNodeActive)}
                            active={isNodeActive}
                            onClick={() => setActiveStep(idx)}
                          />
                          {idx < currentTopic.nodes.length - 1 && (
                            <FlowArrow active={activeStep === idx + 1} />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>

                {/* Explanatory details card */}
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeStep}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.2 }}
                    className="p-5 rounded-2xl border border-neutral-500/20 dark:border-neutral-500/10 bg-neutral-500/5 dark:bg-neutral-500/[0.02]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-2.5 w-2.5 rounded-full bg-neutral-500" />
                        <h4 className="font-semibold text-base text-neutral-900 dark:text-white">
                          {currentTopic.steps[activeStep].title}
                        </h4>
                      </div>
                      {currentTopic.steps[activeStep].stat && (
                        <span className="text-[10px] font-mono font-bold text-neutral-700 dark:text-neutral-400 bg-neutral-500/10 dark:bg-neutral-400/5 px-2 py-0.5 rounded-full border border-neutral-500/10">
                          {currentTopic.steps[activeStep].stat}
                        </span>
                      )}
                    </div>
                    
                    <p className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                      {currentTopic.steps[activeStep].details}
                    </p>

                    <div className="mt-4 pt-3 border-t border-neutral-500/10 flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-400 font-semibold">
                      <Info size={14} />
                      <span>Select other walkthrough steps or click nodes to explore details.</span>
                    </div>
                  </motion.div>
                </AnimatePresence>

              </div>
            </div>
          </div>
        )}

        {activeTab === 'contact' && (
          <div className="space-y-8">
            <div className="p-6 rounded-2xl bg-neutral-50/50 dark:bg-neutral-900/10 border border-neutral-200/50 dark:border-neutral-800/50 max-w-4xl">
              <h3 className="text-xl font-semibold text-neutral-900 dark:text-white mb-2 flex items-center gap-2">
                <Globe size={18} className="text-neutral-500" />
                Get in Touch
              </h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Connect with the creator and maintainer of VoidBox. Click on any contact channel below to open a specialized themed profile containing deep links, mock showcases, and message pathways.
              </p>
            </div>

            {/* Brands Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 max-w-4xl">
              
              {/* Portfolio Card */}
              <div
                onClick={() => setActiveModal('portfolio')}
                className="group cursor-pointer p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 hover:border-neutral-500/50 hover:shadow-[0_0_15px_rgba(168,85,247,0.15)] transition-all duration-300 relative overflow-hidden"
              >
                <div className="p-3 bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 rounded-xl w-fit mb-4 group-hover:scale-110 transition-transform">
                  <Globe size={22} />
                </div>
                <h4 className="font-bold text-neutral-900 dark:text-white mb-1.5 group-hover:text-neutral-500 transition-colors">
                  Personal Portfolio
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed mb-4">
                  Visit the creative developer portal showcasing core engineering specs and active builds.
                </p>
                <a
                  href="https://lyaxsh.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 flex items-center gap-1 hover:underline w-fit relative z-10"
                >
                  <span>lyaxsh.com</span>
                  <ExternalLink size={12} />
                </a>
                <div className="absolute top-0 right-0 w-24 h-24 bg-neutral-500/5 rounded-full blur-xl translate-x-8 -translate-y-8" />
              </div>

              {/* GitHub Card */}
              <div
                onClick={() => setActiveModal('github')}
                className="group cursor-pointer p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 hover:border-neutral-900 dark:hover:border-white hover:shadow-[0_0_15px_rgba(255,255,255,0.05)] transition-all duration-300 relative overflow-hidden"
              >
                <div className="p-3 bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-white rounded-xl w-fit mb-4 group-hover:scale-110 transition-transform">
                  <Github size={22} />
                </div>
                <h4 className="font-bold text-neutral-900 dark:text-white mb-1.5 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors">
                  GitHub Profile
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed mb-4">
                  Inspect public repositories, contribution graphs, and developer workspace templates.
                </p>
                <a
                  href="https://github.com/lyaxsho"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs font-semibold text-neutral-950 dark:text-neutral-300 flex items-center gap-1 hover:underline w-fit relative z-10"
                >
                  <span>github.com/lyaxsho</span>
                  <ExternalLink size={12} />
                </a>
                <div className="absolute top-0 right-0 w-24 h-24 bg-neutral-400/5 rounded-full blur-xl translate-x-8 -translate-y-8" />
              </div>

              {/* Telegram Card */}
              <div
                onClick={() => setActiveModal('telegram')}
                className="group cursor-pointer p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 hover:border-neutral-500/50 hover:shadow-[0_0_15px_rgba(14,165,233,0.15)] transition-all duration-300 relative overflow-hidden"
              >
                <div className="p-3 bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 rounded-xl w-fit mb-4 group-hover:scale-110 transition-transform">
                  <Send size={22} className="rotate-45" />
                </div>
                <h4 className="font-bold text-neutral-900 dark:text-white mb-1.5 group-hover:text-neutral-500 transition-colors">
                  Telegram DM
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed mb-4">
                  Reach out directly for chat sessions, issue reporting, and general Telegram MTProto support.
                </p>
                <a
                  href="https://t.me/sardonic_001"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 flex items-center gap-1 hover:underline w-fit relative z-10"
                >
                  <span>@sardonic_001</span>
                  <ExternalLink size={12} />
                </a>
                <div className="absolute top-0 right-0 w-24 h-24 bg-neutral-500/5 rounded-full blur-xl translate-x-8 -translate-y-8" />
              </div>

              {/* Email Card */}
              <div
                onClick={() => setActiveModal('email')}
                className="group cursor-pointer p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 hover:border-neutral-500/50 hover:shadow-[0_0_15px_rgba(245,158,11,0.15)] transition-all duration-300 relative overflow-hidden"
              >
                <div className="p-3 bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 rounded-xl w-fit mb-4 group-hover:scale-110 transition-transform">
                  <Mail size={22} />
                </div>
                <h4 className="font-bold text-neutral-900 dark:text-white mb-1.5 group-hover:text-neutral-500 transition-colors">
                  Email Address
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed mb-4">
                  Send high-priority communication, proposals, and operational feedback queries.
                </p>
                <a
                  href="mailto:contact@lyaxsh.com"
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 flex items-center gap-1 hover:underline w-fit relative z-10"
                >
                  <span>contact@lyaxsh.com</span>
                  <ExternalLink size={12} />
                </a>
                <div className="absolute top-0 right-0 w-24 h-24 bg-neutral-500/5 rounded-full blur-xl translate-x-8 -translate-y-8" />
              </div>

            </div>
          </div>
        )}
      </div>

      {/* POPUP MODALS PANEL */}
      <AnimatePresence>
        {activeModal && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
            
            {/* Backdrop with Blur */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setActiveModal(null)}
              className="absolute inset-0 vb-scrim"
            />

            {/* Modal Body */}
            <motion.div
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              initial={{ opacity: 0, scale: 0.93, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.93, y: 15 }}
              transition={{ type: 'spring', duration: 0.4 }}
              className="relative z-10 overflow-hidden shadow-2xl rounded-3xl focus:outline-none"
            >

              {/* GitHub Popup Modal */}
              {activeModal === 'github' && (
                <div className="bg-[#000000]/90 backdrop-blur-md text-[#e5e5e5] border border-[#262626] p-6 text-left font-sans w-full max-w-xl relative">
                  
                  {/* Close button inside modal container */}
                  <button
                    onClick={() => setActiveModal(null)}
                    className="absolute top-4 right-4 z-20 p-1.5 rounded-full bg-black/20 hover:bg-[#262626] text-neutral-400 hover:text-white transition-all"
                    title="Close"
                  >
                    <X size={16} />
                  </button>

                  {/* Banner */}
                  <div className="h-16 bg-[#111111] -mx-6 -mt-6 border-b border-[#262626]" />
                  
                  {/* Profile Header */}
                  <div className="flex items-start gap-4 -mt-8 mb-4">
                    <img
                      src="https://github.com/lyaxsho.png"
                      alt="Laksh Nahar"
                      className="w-20 h-20 rounded-full border-4 border-[#000000] bg-[#111111] object-cover"
                    />
                    <div className="pt-9">
                      <h3 className="text-xl font-bold text-white leading-tight">Laksh Nahar</h3>
                      <div className="flex items-center gap-2 text-sm text-[#a3a3a3]">
                        <span>lyaxsho</span>
                        <span className="text-xs px-1.5 py-0.5 rounded border border-[#262626] bg-[#111111]">he/him</span>
                      </div>
                    </div>
                  </div>

                  {/* Bio */}
                  <p className="text-sm text-[#e5e5e5] mb-5 leading-relaxed">
                    Passionate Full-stack developer | AI enthusiast | Solving practical problems to make the world an easier place to live
                  </p>

                  <div className="flex items-center gap-4 text-xs text-[#a3a3a3] mb-6 border-b border-[#171717] pb-4">
                    <div className="flex items-center gap-1">
                      <strong className="text-white">0</strong> followers
                    </div>
                    <div className="flex items-center gap-1">
                      <strong className="text-white">1</strong> following
                    </div>
                    <div className="flex items-center gap-1 ml-auto font-semibold">
                      <Globe size={12} className="inline mr-1 text-[#a3a3a3]" />
                      <a href="https://www.lyaxsh.com/" target="_blank" rel="noopener noreferrer" className="text-[#ffffff] hover:underline">
                        lyaxsh.com
                      </a>
                    </div>
                  </div>

                  {/* Repos Grid */}
                  <h4 className="text-xs font-bold text-[#a3a3a3] uppercase tracking-wider mb-3">Popular Repositories</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
                    
                    {/* VoidBox */}
                    <div className="p-3 bg-[#111111]/80 border border-[#262626] rounded-xl flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <a href="https://github.com/lyaxsho/VoidBox" target="_blank" rel="noopener noreferrer" className="font-semibold text-xs text-[#ffffff] hover:underline">VoidBox</a>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full border border-[#262626] bg-[#000000] text-[#a3a3a3]">Public</span>
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] leading-snug line-clamp-3 mb-2">
                          VoidBox is a modern, privacy-focused file and note sharing platform. It allows users to upload, preview, and share files securely.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-[#a3a3a3]">
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#d4d4d4]" />
                          TypeScript
                        </span>
                        <span>⭐ 1</span>
                      </div>
                    </div>

                    {/* rephraserai */}
                    <div className="p-3 bg-[#111111]/80 border border-[#262626] rounded-xl flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <a href="https://github.com/lyaxsho/rephraserai" target="_blank" rel="noopener noreferrer" className="font-semibold text-xs text-[#ffffff] hover:underline">rephraserai</a>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full border border-[#262626] bg-[#000000] text-[#a3a3a3]">Public</span>
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] leading-snug line-clamp-3 mb-2">
                          Transform your text with AI-powered rewriting, summarizing, translation, and search. Choose your style, unleash creativity.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-[#a3a3a3]">
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#d4d4d4]" />
                          TypeScript
                        </span>
                        <span>⭐ 1</span>
                      </div>
                    </div>

                    {/* status */}
                    <div className="p-3 bg-[#111111]/80 border border-[#262626] rounded-xl flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <a href="https://github.com/lyaxsho/status" target="_blank" rel="noopener noreferrer" className="font-semibold text-xs text-[#ffffff] hover:underline">status</a>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full border border-[#262626] bg-[#000000] text-[#a3a3a3]">Public</span>
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] leading-snug line-clamp-3 mb-2">
                          A modern, password-protected timeline app built with Next.js, Prisma, and Tailwind CSS. Features pixel-perfect UI.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-[#a3a3a3]">
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#d4d4d4]" />
                          TypeScript
                        </span>
                        <span>⭐ 0</span>
                      </div>
                    </div>

                    {/* Downloader-Bot */}
                    <div className="p-3 bg-[#111111]/80 border border-[#262626] rounded-xl flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <a href="https://github.com/lyaxsho/Downloader-Bot" target="_blank" rel="noopener noreferrer" className="font-semibold text-xs text-[#ffffff] hover:underline">Downloader-Bot</a>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full border border-[#262626] bg-[#000000] text-[#a3a3a3]">Public</span>
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] leading-snug line-clamp-3 mb-2">
                          This code is a Python Telegram Bot for downloading content from social media platforms.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-[#a3a3a3]">
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#d4d4d4]" />
                          Python
                        </span>
                        <span>⭐ 0</span>
                      </div>
                    </div>

                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between border-t border-[#171717] pt-4">
                    <button className="h-8 px-4 text-xs font-semibold rounded-lg bg-[#171717] border border-[#262626] hover:bg-[#262626] hover:border-[#a3a3a3] text-white transition-colors">
                      Follow
                    </button>
                    <a
                      href="https://github.com/lyaxsho"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-4 text-xs font-semibold rounded-lg bg-[#d4d4d4] hover:bg-[#e5e5e5] text-white flex items-center gap-1.5 transition-colors"
                    >
                      <Github size={14} />
                      View Full Profile
                    </a>
                  </div>

                </div>
              )}

              {/* Telegram Popup Modal - Mobile Mockup */}
              {activeModal === 'telegram' && (
                <div className="bg-[#000000]/90 backdrop-blur-xl text-white p-0 border border-neutral-800/80 w-full max-w-sm overflow-hidden font-sans relative shadow-2xl rounded-3xl max-h-[85vh] flex flex-col">
                  
                  {/* Local Toast Inside Telegram Shell */}
                  <AnimatePresence>
                    {tgToast && (
                      <motion.div
                        initial={{ opacity: 0, y: 30 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 30 }}
                        className="absolute bottom-20 left-4 right-4 bg-neutral-900/95 border border-neutral-800 text-white text-xs py-2.5 px-4 rounded-xl text-center shadow-lg z-50 font-medium tracking-wide"
                      >
                        {tgToast}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* QR Code Overlay */}
                  <AnimatePresence>
                    {tgShowQrCode && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="absolute inset-0 bg-black/95 z-40 flex flex-col items-center justify-center p-6 text-center"
                      >
                        <div className="mb-4 max-w-[200px] overflow-hidden rounded-3xl">
                          <img
                            src="/telegram_qr.png"
                            alt="Telegram QR Code"
                            className="w-full aspect-square object-contain"
                          />
                        </div>
                        <h4 className="text-white font-bold text-base mb-0.5">ENIGMA QR Code</h4>
                        <p className="text-[11px] text-neutral-500 mb-6">Scan to message @sardonic_001 on Telegram</p>
                        <button
                          onClick={() => setTgShowQrCode(false)}
                          className="py-2.5 px-6 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold transition-colors"
                        >
                          Close
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Expandable PFP Overlay */}
                  <AnimatePresence>
                    {tgPfpExpanded && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setTgPfpExpanded(false)}
                        className="absolute inset-0 bg-black/95 z-50 flex flex-col items-center justify-center p-6 cursor-pointer"
                      >
                        <div className="w-full flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
                          <button onClick={() => setTgPfpExpanded(false)} className="p-1.5 hover:bg-neutral-900 rounded-full text-white">
                            <X size={18} />
                          </button>
                        </div>
                        <div className="my-auto max-w-xs max-h-[70vh] aspect-square rounded-2xl overflow-hidden border border-neutral-800 bg-neutral-950" onClick={(e) => e.stopPropagation()}>
                          <img src="/telegram_pfp.png" alt="ENIGMA" className="w-full h-full object-cover" />
                        </div>
                        <div className="text-[10px] text-neutral-600 mt-2">Click anywhere to close</div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Story Lightbox Overlay */}
                  <AnimatePresence>
                    {tgActiveStoryIndex !== null && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setTgActiveStoryIndex(null)}
                        className="absolute inset-0 bg-black z-40 flex flex-col items-center justify-between p-6 cursor-pointer"
                      >
                        <div className="w-full flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
                          <span className="text-xs text-neutral-400 font-semibold font-mono">Story 0{tgActiveStoryIndex + 1}</span>
                          <button onClick={() => setTgActiveStoryIndex(null)} className="p-1.5 hover:bg-neutral-900 rounded-full text-white">
                            <X size={18} />
                          </button>
                        </div>
                        <div className="my-auto max-w-sm text-center" onClick={(e) => e.stopPropagation()}>
                          {tgActiveStoryIndex === 0 ? (
                            <div className="p-6 rounded-2xl bg-neutral-950 border border-neutral-900 text-white font-serif leading-relaxed text-sm shadow-xl relative text-left">
                              <div className="absolute top-3 left-3 text-neutral-800">
                                <Send size={24} className="rotate-45" />
                              </div>
                              <p className="pl-6 italic">
                                "humans are so dumb these days! they want an ARTIFICIAL intelligence for their problems ...im the dumbest btw"
                              </p>
                            </div>
                          ) : tgActiveStoryIndex === 1 ? (
                            <div className="w-60 h-60 bg-neutral-900/50 border border-neutral-800 rounded-2xl flex items-center justify-center text-neutral-500 text-xs">
                              [Photo Archive - May 2026]
                            </div>
                          ) : (
                            <div className="relative rounded-2xl overflow-hidden border border-neutral-800 bg-neutral-950 max-w-[240px] mx-auto">
                              <img src="/cinema_avatar.jpg" alt="Cinema" className="w-60 h-60 object-cover opacity-70" />
                              <div className="absolute inset-0 flex flex-col justify-end p-4 bg-gradient-to-t from-black via-black/40 to-transparent text-left">
                                <span className="text-[10px] text-neutral-400 font-bold tracking-wider">Desh Mahan</span>
                                <h5 className="font-bold text-xs text-white mt-0.5">ABSOLUTE CINEMA</h5>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="text-[10px] text-neutral-600">Click anywhere to close</div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Header Bar */}
                  <div className="p-4 flex items-center justify-between z-10 shrink-0">
                    <button
                      onClick={() => setActiveModal(null)}
                      className="p-1 hover:bg-neutral-900 rounded-full text-white transition-colors"
                      title="Back"
                    >
                      <ArrowLeft size={22} />
                    </button>
                    <button
                      onClick={() => setActiveModal(null)}
                      className="p-1 hover:bg-neutral-900 rounded-full text-neutral-400 hover:text-white transition-colors"
                      title="Close"
                    >
                      <X size={22} />
                    </button>
                  </div>

                  {/* Scrollable Content Container */}
                  <div className="overflow-y-auto flex-1">
                    
                    {/* Top Identity Block */}
                    <div className="flex flex-col items-center pb-6 border-b border-neutral-900/50">
                      <div className="relative mb-3 cursor-pointer group" onClick={() => setTgPfpExpanded(true)}>
                        <img
                          src="/telegram_pfp.png"
                          alt="ENIGMA"
                          className="w-24 h-24 rounded-full object-cover border border-neutral-800 shadow group-hover:scale-105 transition-transform"
                        />
                        <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-[#e5e5e5] border-2 border-black" />
                      </div>
                      <h3 className="text-xl font-bold italic tracking-wide text-white leading-tight">ENIGMA</h3>
                      <div className="flex items-center gap-1 mt-1 text-[#a3a3a3]">
                        <Shield size={12} className="text-neutral-500" />
                        <span className="text-xs">last seen recently</span>
                      </div>
                    </div>

                    {/* Action Cards Row */}
                    <div className="grid grid-cols-4 gap-2 px-4 py-4 shrink-0">
                      <a
                        href="https://t.me/sardonic_001"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 p-2 bg-[#111111] hover:bg-neutral-900 border border-neutral-900/40 rounded-xl transition-all"
                      >
                        <MessageSquare size={18} className="text-[#e5e5e5]" />
                        <span className="text-[10px] text-neutral-400 font-medium">Message</span>
                      </a>
                      <button
                        onClick={() => {
                          setTgMuted(!tgMuted);
                          triggerTgToast(tgMuted ? 'Notifications unmuted' : 'Muted for 1 hour');
                        }}
                        className="flex flex-col items-center gap-1.5 p-2 bg-[#111111] hover:bg-neutral-900 border border-neutral-900/40 rounded-xl transition-all"
                      >
                        {tgMuted ? <VolumeX size={18} className="text-neutral-400" /> : <Bell size={18} className="text-[#e5e5e5]" />}
                        <span className="text-[10px] text-neutral-400 font-medium">{tgMuted ? 'Unmute' : 'Mute'}</span>
                      </button>
                      <button
                        onClick={() => triggerTgToast('Calling @sardonic_001...')}
                        className="flex flex-col items-center gap-1.5 p-2 bg-[#111111] hover:bg-neutral-900 border border-neutral-900/40 rounded-xl transition-all"
                      >
                        <Phone size={18} className="text-[#e5e5e5]" />
                        <span className="text-[10px] text-neutral-400 font-medium">Call</span>
                      </button>
                      <button
                        onClick={() => triggerTgToast('Send a premium Telegram Gift to ENIGMA')}
                        className="flex flex-col items-center gap-1.5 p-2 bg-[#111111] hover:bg-neutral-900 border border-neutral-900/40 rounded-xl transition-all"
                      >
                        <Gift size={18} className="text-[#e5e5e5]" />
                        <span className="text-[10px] text-neutral-400 font-medium">Gift</span>
                      </button>
                    </div>

                    {/* Music Player Row */}
                    <div
                      onClick={() => setTgPlayingMusic(!tgPlayingMusic)}
                      className="mx-4 p-3 bg-[#111111] hover:bg-neutral-900 border border-neutral-900/40 rounded-2xl flex flex-col gap-2 cursor-pointer select-none transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-lg bg-neutral-800/80 text-neutral-400 ${tgPlayingMusic ? 'animate-pulse' : ''}`}>
                          <Music size={16} />
                        </div>
                        <div className="flex-1 text-left min-w-0">
                          <div className="text-xs text-white font-medium truncate">♫ ENIGMA - AUTOTUNED LOVE</div>
                          <div className="text-[10px] text-[#e5e5e5] mt-0.5 font-medium">
                            {tgPlayingMusic ? 'Playing track' : 'Click to play track'}
                          </div>
                        </div>
                        <div className="text-[10px] text-neutral-500 font-mono">
                          {formatTime(audioCurrentTime)} / {formatTime(audioDuration || 71)}
                        </div>
                      </div>
                      <div
                        className="w-full bg-neutral-800 h-1.5 rounded-full relative cursor-pointer overflow-hidden mt-0.5"
                        onClick={handleProgressClick}
                      >
                        <div
                          className="bg-[#e5e5e5] h-full transition-all duration-100"
                          style={{ width: `${audioProgress}%` }}
                        />
                      </div>
                    </div>

                    {/* Main Details Section */}
                    <div className="px-4 py-4 space-y-4">
                      
                      {/* Channel Row */}
                      <a
                        href="https://t.me/pvrinox"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block p-3 bg-[#111111]/40 hover:bg-[#111111]/80 rounded-2xl border border-neutral-900/40 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs text-[#e5e5e5] font-semibold">Channel</span>
                          <span className="text-[9px] px-2 py-0.5 rounded-full bg-[#171717] text-[#e5e5e5] font-bold">9 subscribers</span>
                        </div>
                        <div className="flex items-center gap-3 text-left">
                          <img
                            src="/cinema_avatar.jpg"
                            alt="ENIGMA'S CINEMA"
                            className="w-11 h-11 rounded-full object-cover border border-neutral-950 shrink-0 shadow"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-white leading-snug flex items-center gap-1">
                              <span>ENIGMA'S CINEMA</span>
                              <ExternalLink size={12} className="text-neutral-500" />
                            </div>
                            <p className="text-xs text-neutral-400 mt-0.5 line-clamp-2">
                              forgotten (2017) 6/10 psychological drama, join for reviews | lyaxsh.com visit for unlimited storage
                            </p>
                          </div>
                          <ChevronRight size={14} className="text-neutral-600" />
                        </div>
                      </a>

                      {/* Bio Row */}
                      <div
                        onClick={() => {
                          navigator.clipboard.writeText('join @pvrinox for reviews | lyaxsh.com visit for unlimited storag');
                          triggerTgToast('Bio text copied!');
                        }}
                        className="flex items-start gap-4 p-3 hover:bg-[#111111]/50 rounded-xl cursor-pointer transition-colors group text-left"
                      >
                        <div className="text-neutral-500 mt-0.5 shrink-0 group-hover:text-neutral-500 transition-colors">
                          <Compass size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-white leading-relaxed font-medium">
                            join <a href="https://t.me/pvrinox" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-neutral-400 hover:underline">@pvrinox</a> for reviews | <a href="https://lyaxsh.com" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-neutral-400 hover:underline">lyaxsh.com</a> visit for unlimited storage
                          </div>
                          <div className="text-[10px] text-neutral-500 mt-0.5">Bio (Click to copy)</div>
                        </div>
                      </div>

                      {/* Username Row */}
                      <div
                        className="flex items-center gap-4 p-3 hover:bg-[#111111]/50 rounded-xl transition-colors text-left"
                      >
                        <div className="text-neutral-500 shrink-0">
                          <Globe size={18} />
                        </div>
                        <div className="flex-1">
                          <a
                            href="https://t.me/sardonic_001"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-white text-sm hover:text-neutral-400 transition-colors"
                          >
                            @sardonic_001
                          </a>
                          <div className="text-[10px] text-neutral-500 mt-0.5">Username</div>
                        </div>
                        <button
                          onClick={() => setTgShowQrCode(true)}
                          className="p-2 bg-neutral-900 hover:bg-neutral-800 text-neutral-400 hover:text-white rounded-lg transition-colors"
                          title="View QR Code"
                        >
                          <QrCode size={14} />
                        </button>
                      </div>

                      {/* Add Contacts Row */}
                      <button
                        onClick={() => {
                          setTgContactAdded(!tgContactAdded);
                          triggerTgToast(tgContactAdded ? 'Contact removed' : 'Contact added successfully');
                        }}
                        className="w-full flex items-center gap-4 p-3 hover:bg-[#111111]/50 rounded-xl transition-colors text-left"
                      >
                        <div className="text-neutral-500 shrink-0">
                          {tgContactAdded ? <CheckCircle size={18} className="text-neutral-500" /> : <UserPlus size={18} />}
                        </div>
                        <div className="font-semibold text-sm text-white">
                          {tgContactAdded ? 'Added to contacts!' : 'Add to contacts'}
                        </div>
                      </button>

                    </div>

                    {/* Navigation Pills Bar */}
                    <div className="px-4 py-2 border-t border-neutral-900/60 flex gap-1 bg-black shrink-0">
                      {['posts', 'gifts', 'links', 'groups'].map((pill) => (
                        <button
                          key={pill}
                          onClick={() => setTgActivePill(pill as any)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all capitalize ${
                            tgActivePill === pill
                              ? 'bg-[#171717] text-neutral-400'
                              : 'bg-neutral-950 text-neutral-400 hover:text-white'
                          }`}
                        >
                          {pill === 'gifts' ? 'Gifts 💝🧸' : pill}
                        </button>
                      ))}
                    </div>

                    {/* Sub-tabs / Stories view */}
                    {tgActivePill === 'posts' && (
                      <div className="p-4 bg-black space-y-4">
                        <div className="flex gap-2">
                          <span className="px-3 py-1 rounded-lg bg-neutral-900 text-white text-[11px] font-bold">All Stories</span>
                          <span className="px-3 py-1 rounded-lg bg-neutral-950 text-neutral-500 text-[11px] font-bold cursor-pointer hover:text-white transition-colors" onClick={() => triggerTgToast('Desh Mahan playlist clicked!')}>
                            Desh Mahan
                          </span>
                        </div>
                        
                        {/* Stories Grid */}
                        <div className="grid grid-cols-3 gap-1.5 pb-8">
                          
                          {/* Story 1 */}
                          <div
                            onClick={() => setTgActiveStoryIndex(0)}
                            className="aspect-square bg-neutral-950 border border-neutral-900/80 rounded-xl p-2.5 flex flex-col justify-between cursor-pointer hover:border-neutral-800 transition-colors relative"
                          >
                            <Send size={12} className="text-neutral-500 rotate-45 shrink-0" />
                            <p className="text-[8px] text-neutral-400 line-clamp-3 text-left font-serif leading-tight">
                              humans are so dumb these days! they want an ARTIFICIAL intelligence for their problems ...im the dumbest btw
                            </p>
                          </div>

                          {/* Story 2 */}
                          <div
                            onClick={() => setTgActiveStoryIndex(1)}
                            className="aspect-square bg-neutral-900/40 border border-neutral-900/80 rounded-xl cursor-pointer hover:border-neutral-800 transition-all flex items-center justify-center text-neutral-600 text-[10px]"
                          >
                            Photo
                          </div>

                          {/* Story 3 */}
                          <div
                            onClick={() => setTgActiveStoryIndex(2)}
                            className="aspect-square rounded-xl overflow-hidden relative cursor-pointer hover:border-neutral-800 transition-all group"
                          >
                            <img src="/cinema_avatar.jpg" alt="Cinema" className="w-full h-full object-cover opacity-60 group-hover:scale-105 transition-transform" />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent flex items-end p-1.5 text-[8px] font-bold text-white text-left">
                              2021
                            </div>
                          </div>

                        </div>
                      </div>
                    )}

                    {tgActivePill === 'gifts' && (
                      <div className="p-6 bg-black text-center text-xs text-neutral-500 space-y-3 pb-8">
                        <div className="p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-left">
                          <div className="font-bold text-white mb-0.5">🎁 Premium Subscription</div>
                          <span className="text-[10px] text-neutral-500">Gifted by friend // Expires in 12 months</span>
                        </div>
                        <div className="p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-left">
                          <div className="font-bold text-white mb-0.5">🧸 Autotuned Teddy</div>
                          <span className="text-[10px] text-neutral-500">Collectible item // Autotuned Love soundtrack</span>
                        </div>
                      </div>
                    )}

                    {tgActivePill === 'links' && (
                      <div className="p-4 bg-black space-y-2 pb-8 text-left">
                        <a
                          href="https://lyaxsh.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-xs hover:border-neutral-500/50 transition-colors"
                        >
                          <span className="font-bold text-white flex items-center gap-1.5">
                            <Link size={12} className="text-neutral-400" />
                            Personal Portfolio (lyaxsh.com)
                          </span>
                          <ExternalLink size={12} className="text-neutral-500" />
                        </a>
                        <a
                          href="https://github.com/lyaxsho"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-xs hover:border-neutral-500/50 transition-colors"
                        >
                          <span className="font-bold text-white flex items-center gap-1.5">
                            <Github size={12} className="text-neutral-400" />
                            GitHub Profile (github.com/lyaxsho)
                          </span>
                          <ExternalLink size={12} className="text-neutral-500" />
                        </a>
                      </div>
                    )}

                    {tgActivePill === 'groups' && (
                      <div className="p-6 bg-black text-center text-xs text-neutral-500 space-y-3 pb-8">
                        <div className="p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-left flex items-center justify-between">
                          <div>
                            <div className="font-bold text-white mb-0.5">💬 VoidBox Devs</div>
                            <span className="text-[10px] text-neutral-500">Core engineering platform</span>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-300">Member</span>
                        </div>
                        <div className="p-3 bg-neutral-900/20 border border-neutral-900 rounded-xl text-left flex items-center justify-between">
                          <div>
                            <div className="font-bold text-white mb-0.5">🍿 Cinema Reviewers</div>
                            <span className="text-[10px] text-neutral-500">Autotuned film ratings channel</span>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-300">Moderator</span>
                        </div>
                      </div>
                    )}

                  </div>

                </div>
              )}

              {/* Email Popup Modal */}
              {activeModal === 'email' && (
                <div className="bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md p-6 text-left border border-neutral-200 dark:border-neutral-800 w-full max-w-md relative">
                  
                  {/* Close button inside modal container */}
                  <button
                    onClick={() => setActiveModal(null)}
                    className="absolute top-4 right-4 z-20 p-1.5 rounded-full bg-black/5 hover:bg-black/10 dark:hover:bg-neutral-800 text-neutral-400 hover:text-neutral-600 dark:hover:text-white transition-all"
                    title="Close"
                  >
                    <X size={16} />
                  </button>

                  <div className="flex items-center gap-3 mb-6 pb-3 border-b border-neutral-100 dark:border-neutral-800/80">
                    <div className="p-2 bg-neutral-500/10 text-neutral-500 rounded-lg">
                      <Mail size={18} />
                    </div>
                    <div>
                      <h3 className="font-bold text-neutral-900 dark:text-white leading-tight">Compose Message</h3>
                      <span className="text-[11px] text-neutral-400 dark:text-neutral-500">Direct transmission to developer</span>
                    </div>
                  </div>

                  {/* Email Mock Form */}
                  <div className="space-y-4 mb-6">
                    <div>
                      <label className="block text-[10px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-wider mb-1">Recipient</label>
                      <div className="w-full p-3 text-sm rounded-xl border border-neutral-100 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/20 text-neutral-900 dark:text-white flex items-center justify-between font-medium">
                        <a href="mailto:contact@lyaxsh.com" className="hover:text-neutral-500 hover:underline">contact@lyaxsh.com</a>
                        <button
                          onClick={copyEmail}
                          className="p-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-500 dark:text-neutral-300 transition-colors flex items-center gap-1.5 text-xs font-semibold"
                        >
                          {copied ? <Check size={13} className="text-neutral-500" /> : <Copy size={13} />}
                          <span>{copied ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-wider mb-1">Default Subject</label>
                      <div className="w-full p-3 text-sm rounded-xl border border-neutral-100 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/20 text-neutral-500 dark:text-neutral-400">
                        Inquiry / Feedback regarding VoidBox File Gateway
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-wider mb-1">Message Preview</label>
                      <div className="w-full p-4 text-xs font-mono rounded-xl border border-neutral-100 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/20 text-neutral-400 dark:text-neutral-500 leading-relaxed">
                        Hi Laksh,<br /><br />
                        I am contacting you regarding your VoidBox application. I would like to query...
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-2">
                    <a
                      href="mailto:contact@lyaxsh.com?subject=Inquiry%20regarding%20VoidBox"
                      className="flex-1 py-3 px-4 rounded-xl bg-neutral-500 hover:bg-neutral-600 text-white font-semibold flex items-center justify-center gap-2 transition-all shadow-[0_4px_12px_rgba(245,158,11,0.2)] dark:shadow-none hover:translate-y-[-1px] text-sm text-center"
                    >
                      <Mail size={16} />
                      Open Default Mail Client
                    </a>
                  </div>

                </div>
              )}

              {/* Portfolio Mini-Portfolio Popup Modal */}
              {activeModal === 'portfolio' && (
                <div className="bg-neutral-950/90 backdrop-blur-md text-white p-6 text-left border border-neutral-500/20 relative overflow-hidden font-sans w-full max-w-lg">
                  
                  {/* Close button inside modal container */}
                  <button
                    onClick={() => setActiveModal(null)}
                    className="absolute top-4 right-4 z-20 p-1.5 rounded-full bg-black/20 hover:bg-[#262626] text-neutral-400 hover:text-white transition-all"
                    title="Close"
                  >
                    <X size={16} />
                  </button>

                  {/* Glowing background shapes */}
                  <div className="absolute -top-12 -left-12 w-32 h-32 bg-neutral-500/10 rounded-full blur-2xl" />
                  <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-neutral-500/10 rounded-full blur-2xl" />

                  <div className="relative z-10">
                    
                    {/* Header */}
                    <div className="mb-5 pb-4 border-b border-neutral-800/80">
                      <span className="text-[10px] font-bold text-neutral-400 tracking-widest uppercase block mb-1">Interactive Portal</span>
                      <h3 className="text-2xl font-black text-white tracking-tight" style={{ fontFamily: 'Georgia, serif' }}>Laksh Nahar</h3>
                      <p className="text-xs text-neutral-400 mt-0.5">Full-Stack Engineer & Automation Architect</p>
                    </div>

                    {/* About */}
                    <div className="space-y-4 text-sm text-neutral-300 leading-relaxed mb-6">
                      <p>
                        I build highly polished web applications and backend automation layers. My development processes focus on making technology intuitive, secure, and fast.
                      </p>

                      {/* Tech stack badges */}
                      <div>
                        <h4 className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider mb-2">Core Technical Stack</h4>
                        <div className="flex flex-wrap gap-1.5">
                          {['Python', 'TypeScript', 'Node.js', 'React', 'Next.js', 'Express', 'PostgreSQL', 'Supabase', 'Tailwind CSS', 'Docker', 'Framer Motion'].map((tech, i) => (
                            <span key={i} className="text-[10px] font-mono px-2 py-0.5 rounded border border-neutral-800 bg-neutral-900/60 text-neutral-300">
                              {tech}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Core Highlights */}
                      <div className="grid grid-cols-2 gap-3 mt-4 pt-2">
                        <div className="p-3 rounded-xl border border-neutral-800/80 bg-neutral-900/30">
                          <h5 className="font-bold text-xs text-neutral-400 mb-1 flex items-center gap-1">
                            <Shield size={12} />
                            Secure Encryption
                          </h5>
                          <p className="text-[10px] text-neutral-400 leading-snug">Designed VoidBox storage leveraging GramJS client sessions & MTProto encryption tunnels.</p>
                        </div>
                        <div className="p-3 rounded-xl border border-neutral-800/80 bg-neutral-900/30">
                          <h5 className="font-bold text-xs text-neutral-400 mb-1 flex items-center gap-1">
                            <Activity size={12} />
                            AI Integration
                          </h5>
                          <p className="text-[10px] text-neutral-400 leading-snug">Created RephraserAI using OpenAI API pipelines for semantic text rewriting.</p>
                        </div>
                      </div>

                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-between border-t border-neutral-900 pt-4">
                      <span className="text-[10px] text-neutral-500 font-mono">lyaxsh.com</span>
                      <a
                        href="https://lyaxsh.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-2.5 px-4 rounded-xl bg-neutral-600 hover:bg-neutral-700 text-white font-semibold text-xs flex items-center gap-1.5 transition-all shadow-[0_4px_12px_rgba(168,85,247,0.2)] hover:translate-y-[-1px]"
                      >
                        <Globe size={13} />
                        Visit Live Site
                      </a>
                    </div>

                  </div>
                </div>
              )}

            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
};

export default PoliciesPage;