import MetallicPaint from './approved/MetallicPaint/MetallicPaint';
import { useReducedMotion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { PrimaryAction } from './approved/controls';
import { Atmosphere } from './approved/atmosphere';
import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { PageType } from '../types';
import { ArrowRight, Clock, File, FileText, Film, Globe, Image, Lock } from './icons';

interface HomePageProps {
  onPageChange: (page: PageType) => void;
  theme: 'dark' | 'light';
  isMenuOpen?: boolean;
}

const HomePage: React.FC<HomePageProps> = ({ onPageChange, theme, isMenuOpen = false }) => {
  const reducedMotion = useReducedMotion();
  const scale = 0.9;
  const navigate = useNavigate();
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      element.dataset.inView = String(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <section className="relative isolate hidden lg:block overflow-hidden min-h-screen px-8 py-10 xl:px-12 xl:py-14 bg-white dark:bg-black text-black dark:text-white">
        <Atmosphere kind="fibers" />
        <div className="relative max-w-[1180px] mx-auto">
          <div className="vb-home-hero grid grid-cols-[1.05fr_.95fr] items-center gap-5 py-8 xl:py-12 min-h-[550px]">
            <div aria-hidden={isMenuOpen || undefined} className={isMenuOpen ? "relative z-10 pointer-events-none" : "relative z-10"}>
              <div className="relative mb-7 h-[86px] w-[136px]">
                <img src={theme === 'dark' ? '/voidbox-wordmark-dark.png' : '/voidbox-wordmark-light.png'} alt="VoidBox"
                  width={136} height={86} fetchPriority="high" className="h-full w-full object-contain object-left" />
                {theme === 'dark' && !reducedMotion && <div className="pointer-events-none absolute inset-0 opacity-30" aria-hidden="true">
                  <MetallicPaint imageSrc="/voidbox-wordmark-dark.png" speed={0.32} distortion={0.04} dispersion={0} dpr={1} />
                </div>}
              </div>
              <h1 className="font-serif text-[clamp(3rem,4.8vw,5rem)] leading-[.98] tracking-[-0.045em] max-w-[620px]">
                A private vault for your files &amp; thoughts.
              </h1>
              <p className="mt-6 max-w-[430px] text-base xl:text-lg leading-relaxed text-neutral-600 dark:text-neutral-400">
                Share files and notes by link, or store files in your own Telegram channel with Secure Upload.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <PrimaryAction onClick={() => navigate('/upload')} data-vault-action="upload">Upload files <ArrowRight size={17} /></PrimaryAction>
                <Link to="/text" data-vault-action="note" className="vb-glass-pill inline-flex min-h-12 items-center px-5 text-sm font-semibold hover:-translate-y-0.5 focus-visible:-translate-y-0.5 transition-transform ease-vb">Write a note</Link>
              </div>
            </div>
            <div ref={stage} className="vb-vault-art relative min-w-0 aspect-square" aria-hidden="true">
              <span className="vb-vault-ring" />
              <div className="vb-vault-stack">
                {[File, Film, Image, FileText, Lock].map((Icon, index) => (
                  <span key={index} className="vb-vault-card vb-glass" data-kind={index === 3 ? 'note' : index === 4 ? 'upload' : undefined} style={{ '--card': index } as React.CSSProperties}><Icon size={33} strokeWidth={1.2} /></span>
                ))}
              </div>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-4">
            {[
              { value: 'Private', title: 'Secure upload', description: 'Store files in your own Telegram channel.', Icon: Lock },
              { value: '8 GB', title: 'Per upload', description: 'Large files are stored on Telegram in parts.', Icon: Globe },
              { value: '15 min to never', title: 'Expiring links', description: 'Choose when a drop should expire.', Icon: Clock },
            ].map(({ value, title, description, Icon }) => (
              <div key={title} className="vb-glass rounded-[24px] p-5 xl:p-6">
                <dt className="text-sm font-semibold mt-3">{title}</dt>
                <dd className="flex flex-col-reverse gap-3">
                  <span className="text-sm text-neutral-600 dark:text-neutral-400">{description}</span>
                  <span className="flex justify-between gap-2 items-center mt-3 font-serif font-normal text-3xl xl:text-4xl tracking-tight">{value}<Icon size={19} /></span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.8 }}
      className="lg:hidden min-h-screen flex items-center justify-center px-6 bg-white dark:bg-black"
    >
      <motion.div
        animate={{ opacity: isMenuOpen ? 0.3 : 1, filter: isMenuOpen ? 'blur(3px)' : 'none' }}
        className={`relative z-0 transition-all duration-300 ${isMenuOpen ? 'pointer-events-none select-none' : ''}`}
      >
        <div className="text-center max-w-2xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 50 }}
            transition={{ delay: 0.1, duration: 0.7 }}
            className="flex justify-center mb-10"
          >
            {theme === 'dark' ? (
              <img
                src="/voidbox-wordmark-dark.png" width={384} height={384}
                alt="VoidBox Logo Dark"
                className="mx-auto max-w-xs sm:max-w-sm md:max-w-md w-full h-auto object-contain"
                style={{ width: '12rem', height: '12rem' }}
                draggable="false"
              />
            ) : (
              <img
                src="/voidbox-wordmark-light.png" width={384} height={384}
                alt="VoidBox Logo Light"
                className="mx-auto max-w-xs sm:max-w-sm md:max-w-md w-full h-auto object-contain"
                style={{ width: '12rem', height: '12rem' }}
                draggable="false"
              />
            )}
          </motion.div>

          <div className="h-5" />
          <div style={{ transform: `scale(${scale})`, transformOrigin: 'top center' }}>
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2, duration: 0.8 }}
            >
              <h1 className="text-5xl md:text-6xl font-light text-neutral-900 dark:text-white mb-6">
                A private vault for your files & thoughts.
              </h1>
            </motion.div>
            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4, duration: 0.8 }}
              className="text-xl text-neutral-600 dark:text-neutral-400 mb-12"
             
            >
              Store, organize, and access your digital life with complete privacy.
            </motion.p>
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6, duration: 0.8 }}
              className="flex flex-col sm:flex-row gap-4 justify-center mb-16"
            >
              <motion.button
                onClick={() => onPageChange('upload')}
                className="bg-neutral-900 dark:bg-white text-white dark:text-black px-8 py-4 rounded-2xl font-semibold text-lg transition-all"
                whileHover={{
                  scale: 1.05,
                  boxShadow: theme === 'dark'
                    ? '0 0 30px rgba(255, 255, 255, 0.3)'
                    : '0 0 30px rgba(0, 0, 0, 0.3)',
                }}
                whileTap={{ scale: 0.95 }}
              >
                Upload Something
              </motion.button>
              <motion.button
                onClick={() => onPageChange('text')}
                className="border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white px-8 py-4 rounded-2xl font-semibold text-lg hover:border-neutral-500 dark:hover:border-neutral-600 hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-all"
                whileHover={{
                  scale: 1.05,
                  boxShadow: theme === 'dark'
                    ? '0 0 20px rgba(255, 255, 255, 0.1)'
                    : '0 0 20px rgba(0, 0, 0, 0.1)',
                }}
                whileTap={{ scale: 0.95 }}
              >
                Paste Text
              </motion.button>
            </motion.div>
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.8, duration: 0.8 }}
              className="text-sm text-neutral-500 dark:text-neutral-600 italic"
             
            >
              Private. Permanent. Yours.
            </motion.p>
          </div>
        </div>
      </motion.div>
    </motion.div>
    </>
  );
};

export default HomePage;