import React, { useMemo, useRef, useState } from 'react';
import { BookOpen, Cloud, Database, Download, Layers, LogIn, LogOut, RefreshCw, RotateCcw, Search, ShieldCheck, Sliders, Upload, HeartPulse } from 'lucide-react';
import {
  AggressivenessProfile,
  AppSettings,
  Candle,
  MacroData,
  OverlayConfig,
  SignalAssessment,
  Timeframe,
} from '../types/nexus';
import { DataHubView } from './DataHubView';
import { SystemHealthPanel } from './SystemHealthPanel';
import {
  DEFAULT_SETTINGS,
  exportAllLocalData,
  importAllLocalData,
  resetAllLocalData,
} from '../utils/storage';

export interface SettingsDataHubProps {
  symbol: string;
  timeframe: Timeframe;
  theme: 'dark' | 'light';
  candles: Candle[];
  assessment: SignalAssessment | null;
  macro?: MacroData | null;
  onOpenChartTab?: () => void;
  onApplyDatasetCandles?: (candles: Candle[], label: string) => void;
}

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onAfterReset: () => void;
  dataHubProps?: SettingsDataHubProps;
  cloudUser?: { uid: string; email: string | null; displayName: string | null } | null;
  cloudSyncing?: boolean;
  cloudLastSyncedAt?: number | null;
  cloudError?: string | null;
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  onManualCloudSync?: () => void;
}

type GuideCategory = 'TÜMÜ' | 'ANA GRAFİK' | 'ALT PANEL' | 'SİNYAL MOTORU';

interface IndicatorDocItem {
  name: string;
  category: Exclude<GuideCategory, 'TÜMÜ'>;
  tf: string;
  regime: string;
  purpose: string;
  howToRead: string;
}

const INDICATOR_DOCS: IndicatorDocItem[] = [
  {
    name: 'Schaff Trend Cycle (STC · 23,50,10)',
    category: 'ALT PANEL',
    tf: '15m – 1d',
    regime: 'Döngü Dönüşü & Erken Trend',
    purpose: 'MACD(23,50) çıktısını iki aşamalı Stokastik döngü normalizasyonundan geçirerek klasik MACD gecikmesini ortadan kaldırır ve yatay gürültüyü bastırır.',
    howToRead: '25 altından yukarı kırılım STC AL (dip dönüşü); 75 üstünden aşağı kırılım STC SAT (tepe dönüşü) üretir. Alttaki parlak yeşil/kırmızı histogram döngü ivmesini gösterir.',
  },
  {
    name: 'Oto Swing AVWAP (Kurumsal Maliyet Çizgileri)',
    category: 'ANA GRAFİK',
    tf: '15m – 1w',
    regime: 'Dinamik Destek / Direnç',
    purpose: 'Son 140 mum içindeki en belirgin Tepe (Swing High) ve Dip (Swing Low) noktalarından hacim ağırlıklı kurumsal maliyet (Anchored VWAP) çizgilerini otomatik başlatır.',
    howToRead: 'Yeşil alt AVWAP dip alıcılarının ortalama maliyet desteğidir; kırmızı üst AVWAP ise tepe satıcılarının maliyet direncidir. Üst AVWAP üzerinde kalıcılık güçlü kırılım teyididir.',
  },
  {
    name: 'Keltner Kanalı (20, 2.0) & McGinley Dinamik (14)',
    category: 'ANA GRAFİK',
    tf: '15m – 4h',
    regime: 'Volatilite & Hız Adaptif Trend',
    purpose: 'ATR bazlı Keltner kanalı ile fiyat hızına göre kendi yumuşatma çarpanını ayarlayan McGinley Dinamik ortalamasını aynı katmanda sunar.',
    howToRead: 'Fiyat mor McGinley çizgisi üstünde kaldıkça trend canlıdır; Bollinger bantları Keltner içine girdiğinde patlama öncesi sıkışma oluşur.',
  },
  {
    name: 'QQE Mod (RSI · ATR · Bollinger)',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'Kırılım & Trend Başlangıcı',
    purpose: 'Hızlı RSI(6,5) üzerinde Wilders ATR iz süren bandı ve 50-bar Bollinger (0.35σ) dar boğaz filtresi uygulayarak sahte momentum sinyallerini ayıklar.',
    howToRead: 'Yeşil çubuklar üst BB eşiğini kırdığında güçlü yukarı momentum (QQE AL); kırmızı çubuklar alt BB eşiğini kırdığında güçlü aşağı momentum (QQE SAT) başlar. Gri çubuklar yatay sıkışma bölgesidir (işlemsiz kal).',
  },
  {
    name: 'Hull Suite (HMA 55 Trend Şeridi)',
    category: 'ANA GRAFİK',
    tf: '15m – 1d',
    regime: 'TREND & Swing',
    purpose: 'HMA(55) ve 2-bar kaydırmalı SHULL çizgisi ile klasik hareketli ortalamalardaki gecikmeyi sıfıra yaklaştırır.',
    howToRead: 'Çizgi yeşile dönüp fiyat üzerinde tutunduğunda yükseliş trendi aktif; kırmızıya dönüp dirence dönüştüğünde düşüş trendi aktiftir. Renk değişim noktaları güçlü trend dönüş uyarısıdır.',
  },
  {
    name: 'SSL Hybrid Kanalı & Taban Çizgisi',
    category: 'ANA GRAFİK',
    tf: '30m – 1d',
    regime: 'TREND & Kırılım Filtresi',
    purpose: '60-barlık Yüksek/Düşük SMA kanalı ile HMA taban çizgisini birleştirerek yatay piyasadaki sahte yön değişimlerini (whipsaw) ayıklar.',
    howToRead: 'Fiyat mavi SSL taban çizgisinin ve yeşil kanalın üstündeyse alıcı bölgesi; kırmızı kanalın altındaysa satıcı bölgesidir.',
  },
  {
    name: 'Bileşik Tepe/Dip & AL/SAT (RSI·MACD·WT·OBV)',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'Dönüş & Momentum',
    purpose: 'RSI, WaveTrend, MACD histogramı, CMF ve CVD akışını -100..+100 arası tek bir bileşik osilatörde toplar.',
    howToRead: '-42 altı DİP ALIM bölgesi, +42 üstü TEPE SATIM bölgesidir. Mavi çizgi turuncu sinyal çizgisini yukarı kesip parlak yeşil histogram oluştuğunda DİP AL; tersinde TEPE SAT üretir.',
  },
  {
    name: 'TDI Pro · VB Bantları + Akıllı Tepe/Dip',
    category: 'ALT PANEL',
    tf: '15m – 1d',
    regime: 'Tüm Rejimler',
    purpose: 'RSI(14) üzerinde fiyat çizgisi (PL - Yeşil), sinyal çizgisi (TSL - Kırmızı), piyasa tabanı (MBL - Turuncu) ve 1.618σ Volatilite Bantlarını (VB - Camgöbeği) izler.',
    howToRead: 'PL çizgisi TSL ve MBL üstüne çıkınca alıcılar güçlenir. VB bant genişliği daraldığında (Düşük VB) zayıf sinyaller elenir. BULL / H-BULL / BEAR / H-BEAR etiketleri repaintsiz uyumsuzlukları gösterir.',
  },
  {
    name: 'Öncü Erken Uyarı (Parkinson ATR · OBV)',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'Dönüş & Kırılım Öncesi',
    purpose: 'Fiyat henüz büyük hareketi başlatmadan hacim ivmesi ve çoklu momentum curl değişimini yakalar.',
    howToRead: 'ÖN AL / DİP sinyali erken birikimi; ÖN SAT / TEPE sinyali dağıtım başlangıcını gösterir. Ana grafikte onaylı AL/SAT gelmeden önce hazırlık radarı olarak okunur.',
  },
  {
    name: 'Akıllı Para Akışı (MFI · CMF · CVD)',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'Kurumsal Akış & Uyumsuzluk',
    purpose: 'Money Flow Index (MFI), Chaikin Money Flow (CMF) ve Kümülatif Hacim Deltasını (CVD) birleştirerek gerçek para giriş/çıkışını ölçer.',
    howToRead: 'Fiyat düşerken akış çizgisi ve yeşil CVD çubukları yükseliyorsa BİRİKİM (gizli alım); fiyat yükselirken akış düşüyorsa DAĞITIM vardır.',
  },
  {
    name: 'Kuantum Momentum (WaveTrend · Squeeze · Fisher)',
    category: 'ALT PANEL',
    tf: '30m – 4h',
    regime: 'Sıkışma & Patlama',
    purpose: 'WaveTrend (10,21), TTM Squeeze sıkışma histogramı, Inverse Fisher RSI ve Williams VixFix dip göstergesini aynı ölçekte birleştirir.',
    howToRead: 'Sarı histogram barları Bollinger/Keltner sıkışmasını gösterir. Sıkışma bitip PATLAMA ↑ (yeşil) veya PATLAMA ↓ (kırmızı) oku yandığında yüksek ivmeli trend başlar.',
  },
  {
    name: 'Rejim Radarı (ADX · DI+ · DI- · CHOP)',
    category: 'ALT PANEL',
    tf: '15m – 1d',
    regime: 'Trend Gücü Ölçümü',
    purpose: 'Piyasanın trendde mi yoksa yatay/testere (chop) modunda mı olduğunu matematiksel olarak ayırır.',
    howToRead: 'ADX ≥ 23 ve CHOP < 55 ise güçlü trend vardır (DI+ > DI- ise AL, DI- > DI+ ise SAT). CHOP > 61.8 ise piyasa yataydır; trend takip sinyallerinden kaçının.',
  },
  {
    name: 'NEXUS Güç (BUB3 + CVD + Fisher)',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'RANGE & TREND',
    purpose: 'BUB3 dip/tepe puanını gerçek alıcı-satıcı hacim deltası (CVD) ve Fisher dönüş çizgisiyle doğrular.',
    howToRead: 'Skor -35 altında yeşil DİP, +35 üstünde kırmızı TEPE verir; alttaki yeşil/kırmızı çubuklar CVD akış yönünü teyit eder.',
  },
  {
    name: 'BUB3 · RSI + Stoch + MACD',
    category: 'ALT PANEL',
    tf: '15m – 1d',
    regime: 'Dönüş Yakalama',
    purpose: 'Üç klasik osilatörü (RSI, StochRSI, MACD) ağırlıklandırarak tek bir -100..+100 döngü göstergesi oluşturur.',
    howToRead: 'Aşırı satımdan (-35 altı) yukarı dönüş DİP, aşırı alımdan (+35 üstü) aşağı kırılım TEPE sinyali üretir.',
  },
  {
    name: 'RSI(14) + EMA(9) & StochRSI (14,14,3,3)',
    category: 'ALT PANEL',
    tf: '15m – 1d',
    regime: 'RANGE & Momentum',
    purpose: 'RSI aşırı bölgelerini ve 9-bar sinyal ortalaması kesişimini, StochRSI ise kısa vadeli hızlı döngü tepe/diplerini ölçer.',
    howToRead: 'RSI 30 altı / StochRSI 20 altı aşırı satım (yukarı tepki adayı); RSI 70 üstü / StochRSI 80 üstü aşırı alım bölgesidir. Tek başına değil fiyat yapısıyla okuyun.',
  },
  {
    name: 'MACD (12,26,9)',
    category: 'ALT PANEL',
    tf: '30m – 1w',
    regime: 'TREND',
    purpose: 'İki üssel ortalama arasındaki farkı ve 9-bar sinyal çizgisiyle oluşturduğu momentum histogramını gösterir.',
    howToRead: 'Parlak yeşil çubuklar = pozitif momentum hızlanıyor; Soluk yeşil = yükseliş hızı kesiliyor. Parlak kırmızı = düşüş hızlanıyor; Soluk kırmızı = düşüş yavaşlıyor.',
  },
  {
    name: 'CVD Net Akış + EMA(20) & Hacim + RVOL',
    category: 'ALT PANEL',
    tf: '5m – 4h',
    regime: 'Hacim Doğrulama',
    purpose: 'Taker alış/satış hacmi farkını (CVD) ve son 20 bar ortalamasına göre göreceli hacmi (RVOL) ölçer.',
    howToRead: 'RVOL ≥ 1.8× parlak yeşil/kırmızı hacim çubukları gerçek kurumsal kırılımı gösterir; düşük RVOL hareketleri sahte kırılım riski taşır.',
  },
  {
    name: 'WaveTrend (10,21) & Squeeze Momentum',
    category: 'ALT PANEL',
    tf: '15m – 4h',
    regime: 'Sıkışma & Dönüş',
    purpose: 'LazyBear Squeeze Momentum ve WaveTrend osilatörünü ayrı panellerde net izlemenizi sağlar.',
    howToRead: 'Squeeze çubuklarının sıfır çizgisi etrafında renk değiştirmesi ve PATLAMA oku yön kırılımını gösterir.',
  },
  {
    name: 'AutoFib (Otomatik Fibonacci Düzeltme & Genişleme)',
    category: 'ANA GRAFİK',
    tf: '15m – 1w',
    regime: 'Geri Çekilme & Hedefleme',
    purpose: 'Son belirgin salınım (Swing High/Low) noktalarından %23.6 – %78.6 düzeltme ve %127.2 – %161.8 genişleme seviyelerini grafikle tam bütünleşik çizer.',
    howToRead: 'Altın Oran (%61.8 – %65.0) bölgesi en güçlü dönüş/destek alanıdır. Kırılım sonrası EXT %127.2 ve %161.8 kâr alma hedefleri olarak kullanılır.',
  },
  {
    name: 'Otomatik Trend Çizgileri & Destek/Direnç (Para Hafızası)',
    category: 'ANA GRAFİK',
    tf: '15m – 1w',
    regime: 'Yapısal Kırılım & S/R',
    purpose: 'Çoklu pivot temaslı düşen direnç/yükselen destek trend çizgilerini ve alıcı/satıcı yoğunlaşma bölgelerini (D1, R1, Pivot) otomatik çizer.',
    howToRead: 'Yeşil alt bant/çizgi alıcıların savunduğu destek; kırmızı üst bant/çizgi satıcıların beklediği dirençtir. Çizgi kırılımı güçlü yön değişimi sinyalidir.',
  },
  {
    name: 'Supertrend (Adaptif 10,3) & UT Bot (Çift Filtreli)',
    category: 'ANA GRAFİK',
    tf: '30m – 4h',
    regime: 'TREND & EXPANSION',
    purpose: 'ATR bazlı iz süren stop çizgileriyle aktif trend yönünü ve mum rengini belirler.',
    howToRead: 'Fiyat yeşil Supertrend & UT Bot üstündeyken yükseliş trendi korunur; aşağı kırıldığında SAT ve kırmızı trend moduna geçer.',
  },
  {
    name: 'NW Zarfı (Nadaraya-Watson Repaintsiz)',
    category: 'ANA GRAFİK',
    tf: '15m – 4h',
    regime: 'RANGE & Dengeli Trend',
    purpose: 'Nedensel (geçmişi değiştirmeyen) kernel regresyon bantları ile fiyatın istatistiksel taşma sınırlarını çizer.',
    howToRead: 'Alt banda temas aşırı ucuzlama (tepki alımı), üst banda temas aşırı uzama (kâr alma/satış) bölgesidir.',
  },
  {
    name: 'EMA Seti (9/21/50/200), Bollinger & Ichimoku Kumo',
    category: 'ANA GRAFİK',
    tf: '1h – 1w',
    regime: 'TREND & Volatilite',
    purpose: 'Klasik kurumsal trend dizilimleri (Golden/Death Cross), 2σ volatilite bantları ve Ichimoku bulut destek/direnç alanlarıdır.',
    howToRead: 'Fiyat EMA 50/200 ve yeşil Kumo bulutu üstündeyken ana trend pozitiftir; Bollinger daralması yaklaşan sert kırılımı işaret eder.',
  },
  {
    name: 'VWAP, Hacim Profili (POC/VA) & Order Block / FVG (SMC)',
    category: 'ANA GRAFİK',
    tf: '5m – 1d',
    regime: 'Likidite & Akıllı Para',
    purpose: 'Gün içi kurumsal ortalama maliyeti (VWAP), en yüksek hacimli adil değeri (POC) ve doldurulmamış fiyat boşluklarını (OB+/FVG) gösterir.',
    howToRead: 'POC ve Bullish OB/FVG kesişimleri yüksek olasılıklı kurumsal tepki noktalarıdır.',
  },
  {
    name: 'NQ-Ichimoku-Fusion (Kumo + QQE/Squeeze)',
    category: 'ANA GRAFİK',
    tf: '15m – 1d',
    regime: 'Bulut Kırılımı & Momentum Teyidi',
    purpose: 'Ichimoku Kumo bulut kırılımı ve Kijun/Kumo retestlerini QQE Mod + TTM Squeeze momentum ivmesi ve RVOL ile doğrulayarak giriş (KUMO-F AL/SAT) ve çıkış sinyalleri üretir.',
    howToRead: 'Fiyat bulut üstüne çıkarken QQE ve Squeeze pozitif ise KUMO-F AL üretir (SL Kumo/Kijun altı). Kijun ve momentum desteği kaybedildiğinde KUMO ÇIKIŞ işaretlenir.',
  },
  {
    name: 'PatternOverlay (100+ Mum Formasyonları)',
    category: 'ANA GRAFİK',
    tf: '15m – 1w',
    regime: 'Yapısal & Çoklu Mum Formasyonu',
    purpose: 'Son 100–240 mumu tarayarak OBO/TOBO, Yükselen/Alçalan Takoz, Bayrak, Fincan Kulp, Üçgen ve Çift Tepe/Dip şekillerini grafikte silik hatlarla çizer.',
    howToRead: 'Grafikteki silik formasyon çizgisine veya başlık etiketine tıklayarak beklenen yönü, tetik eşiğini, ölçülü hedefi ve iptal seviyesini görüntüleyin.',
  },
  {
    name: 'Sinyal Motoru: Connors RSI, 5P Diverjans, Lorentzian & G Katmanı',
    category: 'SİNYAL MOTORU',
    tf: 'Tüm Zaman Dilimleri',
    regime: 'Çoklu Konsensüs & Veto',
    purpose: 'Connors RSI + Parkinson volatilitesi, 5-Pivot RSI uyumsuzluğu, k-NN Lorentzian benzerlik modeli, FOMO hacim ayrıştırıcısı, Emir Defteri duvarları ve Balina On-Chain akışını tek skorda birleştirir.',
    howToRead: 'Sinyal İşaretleri (AL/SAT) yalnızca 4 ana sütun + Makro + Balina G-Katmanı veto testlerinden geçen kapanmış mumlarda üretilir; FOMO hacim tuzakları otomatik filtrelenir.',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onAfterReset,
  dataHubProps,
  cloudUser,
  cloudSyncing,
  cloudLastSyncedAt,
  cloudError,
  onGoogleSignIn,
  onGoogleSignOut,
  onManualCloudSync,
}) => {
  const [subTab, setSubTab] = useState<'GENERAL' | 'DATA_HUB' | 'SYSTEM'>('GENERAL');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [guideCat, setGuideCat] = useState<GuideCategory>('TÜMÜ');
  const [guideQuery, setGuideQuery] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredDocs = useMemo(() => {
    const q = guideQuery.trim().toLowerCase();
    return INDICATOR_DOCS.filter((doc) => {
      if (guideCat !== 'TÜMÜ' && doc.category !== guideCat) return false;
      if (!q) return true;
      return (
        doc.name.toLowerCase().includes(q) ||
        doc.purpose.toLowerCase().includes(q) ||
        doc.howToRead.toLowerCase().includes(q) ||
        doc.regime.toLowerCase().includes(q)
      );
    });
  }, [guideCat, guideQuery]);

  const handleExport = () => {
    const json = exportAllLocalData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-qe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Ayarlar ve sinyal defteri JSON olarak indirildi.');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const ok = importAllLocalData(text);
    setStatusMsg(ok ? 'Veriler başarıyla içe aktarıldı. Sayfa yenileniyor...' : 'Geçersiz JSON dosyası.');
    if (ok) setTimeout(() => onAfterReset(), 600);
  };

  const handleReset = () => {
    resetAllLocalData();
    onUpdateSettings(DEFAULT_SETTINGS);
    setStatusMsg('Tüm yerel veriler sıfırlandı.');
    onAfterReset();
  };

  const handleNotificationsToggle = async (checked: boolean) => {
    if (checked && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setStatusMsg('Tarayıcı bildirim izni verilmedi.');
        return;
      }
    }
    onUpdateSettings({ ...settings, notificationsEnabled: checked });
  };

  const isCleanMode = useMemo(() => {
    const ov = settings.overlays;
    return (
      ov.trendlines === true &&
      (Object.keys(ov) as (keyof OverlayConfig)[]).every((k) =>
        k === 'trendlines' ? ov[k] === true : ov[k] === false
      )
    );
  }, [settings.overlays]);

  const handleToggleCleanMode = (enable: boolean) => {
    const PRE_CLEAN_KEY = 'nexus_qe_pre_clean_overlays_v1';
    if (enable) {
      try {
        localStorage.setItem(PRE_CLEAN_KEY, JSON.stringify(settings.overlays));
      } catch {
        // Ignore storage error
      }
      const nextOv = { ...settings.overlays };
      (Object.keys(nextOv) as (keyof OverlayConfig)[]).forEach((k) => {
        nextOv[k] = k === 'trendlines';
      });
      onUpdateSettings({ ...settings, overlays: nextOv });
      setStatusMsg('Temiz Grafik Modu açıldı (yalnızca fiyat aksiyonu + ince trend çizgileri).');
    } else {
      let restore: OverlayConfig | null = null;
      try {
        const raw = localStorage.getItem(PRE_CLEAN_KEY);
        if (raw) restore = JSON.parse(raw) as OverlayConfig;
      } catch {
        restore = null;
      }
      const hasContent =
        restore &&
        (Object.keys(restore) as (keyof OverlayConfig)[]).some(
          (k) => k !== 'trendlines' && Boolean(restore?.[k])
        );
      onUpdateSettings({
        ...settings,
        overlays: hasContent && restore ? { ...settings.overlays, ...restore } : { ...DEFAULT_SETTINGS.overlays },
      });
      setStatusMsg('Önceki grafik katmanları geri yüklendi.');
    }
  };

  const handleResetDefaultOverlays = () => {
    onUpdateSettings({
      ...settings,
      overlays: { ...DEFAULT_SETTINGS.overlays },
    });
    setStatusMsg('Grafik katmanları başlangıç ayarına (UT Bot + Destek/Direnç + PatternOverlay) sıfırlandı.');
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full bg-slate-100 dark:bg-[#090d16] p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('GENERAL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              subTab === 'GENERAL'
                ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Ayarlar &amp; Rehber</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('DATA_HUB')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              subTab === 'DATA_HUB'
                ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Veri Merkezi &amp; Bağlantı</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('SYSTEM')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              subTab === 'SYSTEM'
                ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <HeartPulse className="w-3.5 h-3.5" />
            <span>Sistem Durumu</span>
          </button>
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          {subTab === 'DATA_HUB'
            ? 'Sağlayıcı sağlığı, çapraz borsa & dataset laboratuvarı'
            : subTab === 'SYSTEM'
            ? 'Sunucu sağlığı, bellek kullanımı & hata günlüğü'
            : 'Sinyal profili, bulut senkronizasyonu & grafik katmanları'}
        </span>
      </div>

      {subTab === 'SYSTEM' ? (
        <SystemHealthPanel />
      ) : subTab === 'DATA_HUB' ? (
        dataHubProps ? (
          <DataHubView {...dataHubProps} />
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Veri Merkezi bağlamı henüz hazır değil.
          </div>
        )
      ) : (
        <>
          {statusMsg && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs font-medium text-sky-500">
              {statusMsg}
            </div>
          )}

      {/* Firebase Bulut Veritabanı & Hesap Senkronizasyonu */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Cloud className={`w-4 h-4 ${cloudUser ? 'text-emerald-500' : 'text-sky-500'}`} />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Firebase Bulut Senkronizasyonu (Firestore)
            </h2>
            {cloudUser && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-emerald-500">
                <ShieldCheck className="w-3.5 h-3.5" /> Bağlı
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {cloudUser
              ? `Aktif Hesap: ${cloudUser.email || cloudUser.displayName || cloudUser.uid} · Açık indikatörler, alt paneller, sinyal defteri ve kilitli sinyaller otomatik buluta yedeklenir.${
                  cloudLastSyncedAt
                    ? ` Son senkron: ${new Date(cloudLastSyncedAt).toLocaleTimeString('tr-TR')}`
                    : ''
                }`
              : 'Google hesabınızla giriş yaparak açtığınız tüm indikatörleri, alt panelleri, izleme listesini ve sinyal takip defterini tüm cihazlarda kalıcı olarak koruyun.'}
          </p>
          {cloudError && <p className="text-xs text-rose-500 font-medium">{cloudError}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {cloudUser ? (
            <>
              {onManualCloudSync && (
                <button
                  type="button"
                  onClick={onManualCloudSync}
                  disabled={cloudSyncing}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-500 text-xs font-semibold hover:bg-sky-500/15 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                  <span>{cloudSyncing ? 'Senkronize...' : 'Şimdi Senkronize Et'}</span>
                </button>
              )}
              {onGoogleSignOut && (
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Çıkış Yap</span>
                </button>
              )}
            </>
          ) : (
            onGoogleSignIn && (
              <button
                type="button"
                onClick={onGoogleSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Google ile Giriş &amp; Bulut Kayıt</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Top Settings Cards Balanced Side-by-Side on Wide Screens */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        {/* General & Risk */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4 h-full">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Genel & Sinyal Profili</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
            <label className="space-y-1.5 block">
              <span className="text-slate-500">Tema</span>
              <select
                value={settings.theme}
                onChange={(e) => onUpdateSettings({ ...settings, theme: e.target.value as 'dark' | 'light' })}
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3"
              >
                <option value="dark">SİYAH (Karanlık Terminal)</option>
                <option value="light">AÇIK (Gündüz Modu)</option>
              </select>
            </label>

            <label className="space-y-1.5 block">
              <span className="text-slate-500">Agresiflik Profili</span>
              <select
                value={settings.aggressiveness}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, aggressiveness: e.target.value as AggressivenessProfile })
                }
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3"
              >
                <option value="CONSERVATIVE">Muhafazakâr (Yüksek Eşik)</option>
                <option value="BALANCED">Dengeli (Varsayılan)</option>
                <option value="AGGRESSIVE">Agresif (Daha Erken Tetik)</option>
              </select>
            </label>

            <label className="space-y-1.5 block">
              <span className="text-slate-500">Güven Eşiği ({settings.confidenceThreshold})</span>
              <input
                type="range"
                min={50}
                max={90}
                value={settings.confidenceThreshold}
                onChange={(e) => onUpdateSettings({ ...settings, confidenceThreshold: Number(e.target.value) })}
                className="w-full accent-sky-500 mt-2"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-slate-500">Otomatik Tarama Aralığı (dk)</span>
              <input
                type="number"
                min={1}
                max={60}
                value={settings.scanIntervalMin}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, scanIntervalMin: Math.max(1, Number(e.target.value) || 5) })
                }
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-slate-500">Hesap Bakiyesi (USDT)</span>
              <input
                type="number"
                min={10}
                value={settings.accountBalanceUsdt}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, accountBalanceUsdt: Math.max(10, Number(e.target.value) || 1000) })
                }
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-slate-500">İşlem Başı Risk (%)</span>
              <input
                type="number"
                step="0.25"
                min={0.25}
                max={10}
                value={settings.riskPerTradePct}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, riskPerTradePct: Math.max(0.25, Number(e.target.value) || 1) })
                }
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
              />
            </label>
          </div>
        </div>

        {/* Indicator Params & Proxy */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-4 h-full">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Gösterge Parametreleri & Proxy</h2>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
          <label className="space-y-1.5 block">
            <span className="text-slate-500">NW Bandwidth</span>
            <input
              type="number"
              step="0.5"
              min={2}
              max={24}
              value={settings.indicatorParams.nwBandwidth}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  indicatorParams: { ...settings.indicatorParams, nwBandwidth: Number(e.target.value) || 8 },
                })
              }
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
            />
          </label>

          <label className="space-y-1.5 block">
            <span className="text-slate-500">NW ATR Çarpanı</span>
            <input
              type="number"
              step="0.1"
              min={1}
              max={6}
              value={settings.indicatorParams.nwMultiplier}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  indicatorParams: { ...settings.indicatorParams, nwMultiplier: Number(e.target.value) || 2.5 },
                })
              }
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
            />
          </label>

          <label className="space-y-1.5 block">
            <span className="text-slate-500">SL ATR Çarpanı</span>
            <input
              type="number"
              step="0.1"
              min={1}
              max={4}
              value={settings.indicatorParams.atrMultiplier}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  indicatorParams: { ...settings.indicatorParams, atrMultiplier: Number(e.target.value) || 1.5 },
                })
              }
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
            />
          </label>

          <label className="space-y-1.5 block">
            <span className="text-slate-500">BUB3 Yumuşatma</span>
            <input
              type="number"
              min={1}
              max={10}
              value={settings.indicatorParams.bub3Smoothing}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  indicatorParams: { ...settings.indicatorParams, bub3Smoothing: Number(e.target.value) || 3 },
                })
              }
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
            />
          </label>
        </div>

        <label className="space-y-1.5 block text-xs">
          <span className="text-slate-500">Özel Proxy URL (Opsiyonel Cloudflare Worker — bölge/CORS engeli yedeği)</span>
          <input
            type="url"
            value={settings.proxyUrl}
            onChange={(e) => onUpdateSettings({ ...settings, proxyUrl: e.target.value })}
            placeholder="https://my-worker.example.workers.dev/"
            className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-3 font-mono"
          />
        </label>

        <div className="flex flex-wrap gap-5 text-xs pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.mobileBottomNav}
              onChange={(e) => onUpdateSettings({ ...settings, mobileBottomNav: e.target.checked })}
              className="accent-sky-500"
            />
            <span>Mobilde Alt Tab Bar Göster</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) => handleNotificationsToggle(e.target.checked)}
              className="accent-sky-500"
            />
            <span>İzleme Listesinde GÜÇLÜ Sinyal Bildirimi</span>
          </label>
          </div>
        </div>
      </div>

      {/* Chart Appearance & Layer Persistence Settings */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-500 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Grafik Görünümü &amp; Katman Tercihleri
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                İlk açılışta yalnızca UT Bot, Destek/Direnç ve PatternOverlay açık gelir; yaptığınız tüm katman değişiklikleri kapanışta kalıcı olarak saklanır.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetDefaultOverlays}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-500 hover:text-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Başlangıç Katmanlarına Dön</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-3 py-2.5 cursor-pointer">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">Temiz Mod (Fiyat + İnce Trend)</div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                Tüm ikincil katmanları kapatır, ince trend çizgilerini korur.
              </div>
            </div>
            <input
              type="checkbox"
              checked={isCleanMode}
              onChange={(e) => handleToggleCleanMode(e.target.checked)}
              className="accent-sky-500 shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-3 py-2.5 cursor-pointer">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">UT + Nadaraya Kombinasyonu</div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                Erken Tepe/Dip + UT Bot &amp; büyük hacim tuzak korumalı net AL/SAT noktaları.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.overlays.utNadaraya}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  overlays: { ...settings.overlays, utNadaraya: e.target.checked },
                })
              }
              className="accent-sky-500 shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] px-3 py-2.5 cursor-pointer">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">PatternOverlay (Formasyonlar)</div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                100+ mum formasyonunu silik hatlarla çizer (tıklanabilir).
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.overlays.patternOverlay}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  overlays: { ...settings.overlays, patternOverlay: e.target.checked },
                })
              }
              className="accent-sky-500 shrink-0"
            />
          </label>
        </div>
      </div>

      {/* Data Export / Import / Reset */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Dışa Aktar (JSON)
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" /> İçe Aktar (JSON)
        </button>
        <input ref={fileInputRef} type="file" accept=".json" onChange={handleImport} className="hidden" />

        <button
          type="button"
          onClick={handleReset}
          className="col-span-2 sm:col-span-1 sm:ml-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Tüm Yerel Veriyi Sıfırla
        </button>
      </div>

      {/* Quality Guide: Which Charts & Indicators Work Healthiest in Each Timeframe */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-sky-500 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Grafik Katmanları & İndikatörler İçin Zaman Dilimi Rehberi
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Hangi grafik aracının hangi zaman diliminde (5m – 1w) ve hangi piyasa rejiminde en sağlıklı çalıştığını özetler.
              </p>
            </div>
          </div>
        </div>

        {/* Quick Timeframe Presets */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5">
            <div className="font-mono font-bold text-sky-500">5m – 15m · Kısa Vade / Scalp</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Anlık emir defteri akışı ve gün içi likidite hedefleri öne çıkar.{' '}
              <strong>En sağlıklı:</strong> Liquidity Walls (Bid/Ask Duvarları), VWAP, CVD Net Akış ve Anlık Imbalance Score.
            </p>
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Dikkat: EMA kesişimleri ve Ichimoku 5m grafikte çok sık sahte sinyal üretir; 15m altında tek başına trend takibi yapmayın.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5">
            <div className="font-mono font-bold text-emerald-500">30m – 1h · Gün İçi Swing (Önerilen)</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Gürültü ile tepki hızı arasındaki en dengeli bölgedir.{' '}
              <strong>En sağlıklı:</strong> NEXUS Akıllı Güç (BUB3 + CVD), NW Zarfı, Supertrend, OB/FVG (SMC) ve Squeeze Momentum.
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              İpucu: 1h sinyalini mutlaka 4H/1D yönü ve G Katmanı (Balina Akışı) ile birlikte okuyun.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3 space-y-1.5">
            <div className="font-mono font-bold text-purple-500">4h – 1d / 1w · Ana Trend & Pozisyon</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Kurumsal yön ve makro döngülerin en net okunduğu dilimlerdir.{' '}
              <strong>En sağlıklı:</strong> EMA (50/200), Ichimoku Kumo, Hacim Profili (POC/VA), Destek/Direnç ve G Katmanı (Balina + MVRV-Z).
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              İpucu: 4h ve 1d aynı yöndeyse alt zaman dilimlerindeki düzeltmeler trend yönünde fırsat üretir.
            </p>
          </div>
        </div>

        {/* Bar Colors & Direction Guide */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090d16] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              Kırmızı & Yeşil Çubuklar Ne Anlama Gelir? (Yön Okuma Kılavuzu)
            </h3>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Alt Panel Histogramları &amp; Haftalık R Grafiği
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-[11px]">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-emerald-500">
                <span className="w-2.5 h-3.5 rounded-xs bg-emerald-500 inline-block shrink-0" />
                <span>Parlak Yeşil Çubuk</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">
                Pozitif bölgede ivme artıyor (yükseliş hızlanıyor). QQE Mod ve Bileşik panelde güçlü <strong>YUKARI / AL</strong> yönünü teyit eder.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-emerald-400">
                <span className="w-2.5 h-3.5 rounded-xs bg-emerald-500/40 inline-block shrink-0" />
                <span>Soluk Yeşil Çubuk</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">
                Fiyat hâlâ pozitif tarafta ama yükseliş gücü yavaşlıyor. Kâr alma veya olası <strong>TEPE dönüşü</strong> için erken uyarıdır.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-500">
                <span className="w-2.5 h-3.5 rounded-xs bg-rose-500 inline-block shrink-0" />
                <span>Parlak Kırmızı Çubuk</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">
                Negatif bölgede satış baskısı derinleşiyor. Güçlü <strong>AŞAĞI / SAT</strong> momentumunun sürdüğünü gösterir.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-400">
                <span className="w-2.5 h-3.5 rounded-xs bg-rose-500/40 inline-block shrink-0" />
                <span>Soluk Kırmızı Çubuk</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">
                Düşüş ivmesi kesilmeye başlıyor (satıcı yorulması). <strong>DİP dönüşü</strong> hazırlığını ve kısa vadeli tepki olasılığını işaret eder.
              </p>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-3.5 rounded-xs bg-slate-400/60 inline-block shrink-0" />
                <span>Gri / Sarı (Sıkışma)</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">
                QQE Mod gri çubukları veya Squeeze sarı barları piyasanın yatay/sıkışma içinde olduğunu ve net kırılım beklenmesi gerektiğini söyler.
              </p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2">
            <strong>Dashboard Haftalık R Grafiği:</strong> Yeşil çubuklar o hafta kapanan sinyallerin net kâr (+R) ürettiğini, kırmızı çubuklar ise net zarar (-R) kapattığını gösterir.
          </p>
        </div>

        {/* Filter & Search Bar for All Indicators */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-[#090d16] p-1 rounded-lg">
            {(['TÜMÜ', 'ANA GRAFİK', 'ALT PANEL', 'SİNYAL MOTORU'] as GuideCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setGuideCat(cat)}
                className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  guideCat === cat
                    ? 'bg-white dark:bg-[#0f1626] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090d16] px-2.5 h-9 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={guideQuery}
              onChange={(e) => setGuideQuery(e.target.value)}
              placeholder="İndikatör ara (ör. QQE, Hull, RSI)..."
              className="w-full bg-transparent text-xs focus:outline-none"
            />
          </div>
        </div>

        {/* Complete Per-Indicator Encyclopedia Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-[#0b101b] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-3 py-2.5 font-semibold">İndikatör / Katman</th>
                <th className="text-left px-3 py-2.5 font-semibold">Tür · İdeal TF</th>
                <th className="text-left px-3 py-2.5 font-semibold">Ne İşe Yarar?</th>
                <th className="text-left px-3 py-2.5 font-semibold">Nasıl Okunur? (AL / SAT / Yön)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredDocs.map((row) => (
                <tr key={row.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                  <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-slate-100 min-w-[200px]">
                    <div>{row.name}</div>
                    <div className="text-[10.5px] font-mono font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                      {row.regime}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{row.category}</div>
                    <div className="font-bold text-sky-500">{row.tf}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 leading-relaxed min-w-[230px]">
                    {row.purpose}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 leading-relaxed min-w-[250px]">
                    {row.howToRead}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
