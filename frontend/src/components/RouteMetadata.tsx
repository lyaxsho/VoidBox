import { useEffect } from 'react';

const origin = 'https://voidbox.lyaxsh.com';
const home = {
  title: 'VoidBox | Private File Vault',
  description: 'Share files and notes by link, set an expiry, or store files in your own Telegram channel with Secure Upload.',
};

const pages: Record<string, { title: string; description: string; publicPath?: string }> = {
  '/': { ...home, publicPath: '/' },
  '/dashboard': { title: 'Dashboard | VoidBox', description: 'Your VoidBox vault.' },
  '/policies': {
    title: 'About and Policies | VoidBox',
    description: 'Learn how VoidBox handles file storage, Telegram linking, shared links, and expiry.',
    publicPath: '/policies',
  },
  '/docs': { title: 'API and command line | VoidBox', description: 'Upload, find and share your VoidBox files from a terminal or your own scripts.', publicPath: '/docs' },
  '/library': { title: 'My Drops | VoidBox', description: 'Find and organise files and notes in your vault.' },
  '/media': { title: 'Media | VoidBox', description: 'Every photo and video in your vault, by upload month.' },
  '/links': { title: 'Links | VoidBox', description: 'Every share link you made, across your drops.' },
  '/trash': { title: 'Trash | VoidBox', description: 'Restore deleted drops and folders, or delete them forever.' },
  '/settings/developer': { title: 'Developer | VoidBox', description: 'Access tokens and API docs.' },
  '/upload': { title: 'Upload Files | VoidBox', description: 'Choose where to store your files and when their links expire.' },
  '/text': { title: 'Write a Note | VoidBox', description: 'Create a note and share it by link.' },
  '/preview': { title: 'File Preview | VoidBox', description: 'View or download a VoidBox file.' },
  '/admin': { title: 'Administration | VoidBox', description: 'VoidBox administration.' },
  '/verify-email': { title: 'Verify Email | VoidBox', description: 'Verify your VoidBox email address.' },
  '/magic-link': { title: 'Sign In | VoidBox', description: 'Sign in to your VoidBox vault.' },
  '/change-password': { title: 'Change Password | VoidBox', description: 'Update your VoidBox password.' },
};

export default function RouteMetadata({ pathname }: { pathname: string }) {
  useEffect(() => {
    const page = Object.prototype.hasOwnProperty.call(pages, pathname) ? pages[pathname] : /^\/file\/[^/]+$/.test(pathname)
      ? pages['/preview']
      : /^\/s\/[^/]+$/.test(pathname) ? { title: 'Shared file | VoidBox', description: 'A file shared with you through VoidBox.' }
      : { title: 'Page Not Found | VoidBox', description: 'The requested VoidBox page could not be found.' };
    document.title = page.title;

    for (const [name, content] of Object.entries({
      description: page.description,
      robots: page.publicPath ? 'index, follow' : 'noindex, nofollow',
      'twitter:title': page.title,
      'twitter:description': page.description,
    })) document.head.querySelector(`meta[name="${name}"]`)?.setAttribute('content', content);

    const url = origin + (page.publicPath ?? '/');
    for (const [name, content] of Object.entries({ title: page.title, description: page.description, url })) {
      document.head.querySelector(`meta[property="og:${name}"]`)?.setAttribute('content', content);
    }

    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!page.publicPath) {
      canonical?.remove();
    } else if (canonical) {
      canonical.href = url;
    } else {
      const link = document.createElement('link');
      link.rel = 'canonical';
      link.href = url;
      document.head.append(link);
    }
  }, [pathname]);

  return null;
}
