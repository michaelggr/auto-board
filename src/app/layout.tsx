import type { Metadata } from 'next';
import './globals.css';
import { StatusProvider, TokenGate, Nav, StatusBanner } from '@/components/Status';

export const metadata: Metadata = {
  title: 'auto-board 自动化看板',
  description: 'HA / 米家极客版自动化运行数据看板',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <StatusProvider>
          <TokenGate>
            <Nav />
            <StatusBanner />
            <div className="shell">{children}</div>
          </TokenGate>
        </StatusProvider>
      </body>
    </html>
  );
}
