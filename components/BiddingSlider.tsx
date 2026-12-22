import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../utils/ui';
import { usePassengerI18n } from '../config/passengerI18n';

interface BiddingSliderProps {
  basePrice: number;
  onBidChange: (extra: number) => void;
  className?: string;
  showTotal?: boolean;
  reducedMotion?: boolean;
}

export const BiddingSlider: React.FC<BiddingSliderProps> = ({
  basePrice,
  onBidChange,
  className,
  showTotal = true,
  reducedMotion = false
}) => {
  const { t, direction } = usePassengerI18n();
  const steps = [0, 5, 10, 20];
  const [selectedStep, setSelectedStep] = useState(0);

  const handleSelect = (val: number) => {
    setSelectedStep(val);
    onBidChange(val);
  };

  return (
    <div className={cn("p-4 bg-slate-50 border border-slate-200 rounded-lg", className)}>
      <div className="flex justify-between items-end mb-5" dir={direction}>
        <div>
          <h3 className="font-semibold text-slate-800 tracking-wide text-base">{t('תמריץ עידוד מיוחד')}</h3>
          <p className="text-xs text-slate-500 font-medium">{t('אפשר לבחור תמריץ של 0, 5, 10 או 20 ש״ח לבקשה')}</p>
        </div>
        {showTotal && (
          <div className="text-left" dir="ltr">
            <span className="text-[10px] text-slate-400 font-bold block mb-[-4px]">{t('סה״כ')}</span>
            <span className="text-3xl font-black text-primary-600 block leading-none">₪{basePrice + selectedStep}</span>
          </div>
        )}
      </div>

      <div className="relative flex justify-between items-center px-4 py-2" dir={direction}>
        {/* Background Track */}
        <div className="absolute left-4 right-4 h-3 bg-slate-200 rounded-full top-1/2 -translate-y-1/2 shadow-inner" />
        
        {/* Active Fill Track */}
        <motion.div 
          className="absolute right-4 h-3 bg-gradient-to-l from-primary-400 to-primary-600 rounded-full top-1/2 -translate-y-1/2 shadow-[0_0_10px_theme(colors.primary.400)] text-transparent"
          initial={false}
          animate={{ width: `calc(${(steps.indexOf(selectedStep) / (steps.length - 1)) * 100}% - 0%)` }}
          transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 400, damping: 30 }}
        />

        {steps.map((val) => {
          const isActive = val <= selectedStep;
          const isSelected = val === selectedStep;
          return (
            <button
              key={val}
              type="button"
              onClick={() => handleSelect(val)}
              aria-pressed={isSelected}
              className="relative z-10 flex flex-col items-center group touch-none outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 motion-reduce:transition-none"
            >
              <motion.div 
                className={cn(
                  "w-11 h-11 rounded-full flex items-center justify-center transition-colors bg-white shadow-md relative",
                  isSelected ? "border-0 shadow-[0_4px_20px_theme(colors.primary.500)] bg-primary-50" : 
                  isActive ? "border-4 border-primary-500" : "border-4 border-slate-300 active:scale-95"
                )}
                animate={{ scale: reducedMotion ? 1 : isSelected ? 1.3 : 1 }}
                transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 25 }}
              >
                {isSelected && !reducedMotion && <div className="absolute inset-0 bg-primary-500 opacity-20 rounded-full animate-ping"></div>}
                <span className={cn(
                  "text-xs font-black relative z-20", 
                  isSelected ? "text-primary-700 text-sm" : isActive ? "text-primary-600" : "text-slate-400"
                )}>
                  {val === 0 ? t('ללא') : `+${val}`}
                </span>
              </motion.div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
