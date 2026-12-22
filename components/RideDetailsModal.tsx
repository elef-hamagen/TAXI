import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface RideDetailsModalProps {
  title: string;
  icon: React.ReactNode;
  content: React.ReactNode;
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Elegant, Production-Grade Modal for Ride Details
 * 
 * Design: Professional Minimalism with Elegant Depth
 * - White background with subtle shadow
 * - Unified color system (Primary Blue, Accent Gold)
 * - Closes on: ESC key, click outside, close button
 * - RTL-ready
 * - Mobile: Bottom sheet, Desktop: Centered modal
 */
export const RideDetailsModal: React.FC<RideDetailsModalProps> = ({
  title,
  icon,
  content,
  isOpen,
  onClose
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // Handle ESC key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      // Prevent body scroll
      document.body.style.overflow = 'hidden';
    }

    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = 'unset';
    };
  }, [isOpen, onClose]);

  // Handle click outside modal
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === modalRef.current) {
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      ref={modalRef}
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      dir="rtl"
    >
      {/* Modal Container */}
      <div
        ref={contentRef}
        className="bg-white w-full sm:w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl animate-in slide-in-from-bottom-5 sm:zoom-in-95 duration-300 overflow-hidden border-t-4 border-primary-500"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 p-6 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
          <div className="flex items-center gap-4 flex-1 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-primary-50 border border-primary-200 flex items-center justify-center text-primary-600 flex-shrink-0">
              {icon}
            </div>
            <h2 id="modal-title" className="font-black text-lg text-slate-900 truncate">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-full hover:bg-slate-100 active:bg-slate-200 transition-colors flex items-center justify-center text-slate-500 hover:text-slate-700 flex-shrink-0"
            aria-label="סגור"
            title="סגור (ESC)"
          >
            <X size={20} strokeWidth={3} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto max-h-[calc(100vh-200px)] sm:max-h-96 text-slate-900">
          <div className="space-y-3">
            {content}
          </div>
        </div>

        {/* Footer - Subtle divider */}
        <div className="h-1 bg-gradient-to-r from-primary-500/0 via-primary-500/20 to-primary-500/0" />
      </div>
    </div>
  );
};
