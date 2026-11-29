import React from 'react';
import { Category } from '../types';
import { Soup, IceCream, UtensilsCrossed, LayoutGrid, ChefHat, Coffee, CakeSlice, Pizza } from 'lucide-react';
import { motion } from 'motion/react';

interface CategoryFilterProps {
  activeCategory: Category;
  setActiveCategory: (category: Category) => void;
  /** Kategori asli dari data menu kasir. Tab dibangun dari daftar ini. */
  categories: string[];
}

type CategoryStyle = {
  icon: any;
  baseClass: string;
  activeClass: string;
};

// Ikon & warna dikenali dari nama kategorinya; nama lain tetap tampil dengan
// gaya netral, jadi kategori baru di database tidak pernah "hilang" dari tab.
const KNOWN_STYLES: { match: RegExp; style: CategoryStyle }[] = [
  {
    match: /bakso|mie|noodle|pasta/i,
    style: {
      icon: Soup,
      baseClass: 'bg-red-50 text-red-500 border-red-100',
      activeClass: 'bg-red-500 text-white shadow-md shadow-red-500/30 border-red-500'
    }
  },
  {
    match: /nasi|rice|makanan|main course|paket/i,
    style: {
      icon: ChefHat,
      baseClass: 'bg-amber-50 text-amber-600 border-amber-100',
      activeClass: 'bg-amber-500 text-white shadow-md shadow-amber-500/30 border-amber-500'
    }
  },
  {
    match: /goreng|snack|camilan/i,
    style: {
      icon: UtensilsCrossed,
      baseClass: 'bg-yellow-50 text-yellow-600 border-yellow-100',
      activeClass: 'bg-yellow-500 text-white shadow-md shadow-yellow-500/30 border-yellow-500'
    }
  },
  {
    match: /ice|es krim|dessert|pencuci/i,
    style: {
      icon: IceCream,
      baseClass: 'bg-cyan-50 text-cyan-500 border-cyan-100',
      activeClass: 'bg-cyan-500 text-white shadow-md shadow-cyan-500/30 border-cyan-500'
    }
  },
  {
    match: /kue|cake|roti|bakery/i,
    style: {
      icon: CakeSlice,
      baseClass: 'bg-pink-50 text-pink-500 border-pink-100',
      activeClass: 'bg-pink-500 text-white shadow-md shadow-pink-500/30 border-pink-500'
    }
  },
  {
    match: /minum|drink|kopi|coffee|teh|juice/i,
    style: {
      icon: Coffee,
      baseClass: 'bg-blue-50 text-blue-500 border-blue-100',
      activeClass: 'bg-blue-500 text-white shadow-md shadow-blue-500/30 border-blue-500'
    }
  }
];

const NEUTRAL_STYLE: CategoryStyle = {
  icon: Pizza,
  baseClass: 'bg-slate-50 text-slate-500 border-slate-200',
  activeClass: 'bg-slate-700 text-white shadow-md shadow-slate-700/30 border-slate-700'
};

const ALL_STYLE: CategoryStyle = {
  icon: LayoutGrid,
  baseClass: 'bg-orange-50 text-orange-500 border-orange-100',
  activeClass: 'bg-orange-500 text-white shadow-md shadow-orange-500/30 border-orange-500'
};

const styleFor = (name: string): CategoryStyle => {
  if (name === 'Semua') return ALL_STYLE;
  const found = KNOWN_STYLES.find((entry) => entry.match.test(name));
  return found ? found.style : NEUTRAL_STYLE;
};

export default function CategoryFilter({ activeCategory, setActiveCategory, categories }: CategoryFilterProps) {
  const tabs = ['Semua', ...categories.filter((c) => c && c !== 'Semua')];

  return (
    <div className="flex gap-4 sm:gap-6 overflow-x-auto px-4 py-4 -mx-4 sm:mx-0 sm:px-0 no-scrollbar scroll-smooth after:content-[''] after:w-1 after:shrink-0 sm:after:hidden">
      {tabs.map((name) => {
        const { icon: Icon, baseClass, activeClass } = styleFor(name);
        const isActive = activeCategory === name;
        return (
          <button
            key={name}
            onClick={() => setActiveCategory(name)}
            className="flex flex-col items-center gap-2 group outline-none shrink-0 relative"
          >
            <motion.div
              whileTap={{ scale: 0.9 }}
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center transition-all duration-300 border relative z-0 ${
                isActive ? 'border-transparent text-white' : `${baseClass} hover:opacity-80`
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="activeCategoryBg"
                  className={`absolute inset-0 rounded-full -z-10 ${activeClass}`}
                  transition={{ type: 'spring', stiffness: 350, damping: 25 }}
                />
              )}
              <Icon size={24} strokeWidth={isActive ? 2.5 : 2} className="relative z-10" />
            </motion.div>
            <span
              className={`text-[9px] sm:text-[10px] font-bold uppercase tracking-wider transition-colors mt-1 whitespace-nowrap ${
                isActive ? 'text-primary' : 'text-text-light'
              }`}
            >
              {name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
