const MEDICINES = [
  {
    name: 'Cap. Omeprazole 20 mg',
    english: '1 capsule before breakfast, for 14 days',
    urdu: 'ایک کیپسول ناشتے سے پہلے، 14 دن',
  },
  {
    name: 'Tab. Paracetamol 500 mg',
    english: '1 tablet morning and evening, after food',
    urdu: 'ایک گولی صبح اور شام، کھانے کے بعد',
  },
  {
    name: 'Tab. Cetirizine 10 mg',
    english: '1 tablet at night, if needed',
    urdu: 'ایک گولی رات کو، ضرورت ہو تو',
  },
];

/**
 * An example prescription, as the app prints one: English on the left, Urdu on the right. Drawn as
 * markup so it stays sharp and needs no download; decorative, and everybody on it is made up.
 */
export function PrescriptionPicture() {
  return (
    <div aria-hidden className="w-full border border-rule-strong bg-white text-ink">
      <div className="flex items-start justify-between gap-4 border-b border-graphite-700 px-6 pt-6 pb-4">
        <div>
          <p className="text-md font-semibold">Dr. Sara Khan</p>
          <p className="text-xs text-graphite-600">MBBS, FCPS (Medicine)</p>
          <p className="mt-1.5 text-xs text-graphite-600">Lakeside Medical Centre, Lahore</p>
        </div>
        <div dir="rtl" lang="ur" className="text-start">
          <p className="text-md font-semibold">ڈاکٹر سارہ خان</p>
          <p className="text-xs text-graphite-600">ماہر امراضِ طب</p>
          <p className="mt-1.5 text-xs text-graphite-600">لیک سائیڈ میڈیکل سینٹر، لاہور</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-x-5 gap-y-1 border-b border-rule px-6 py-2.5 text-xs text-graphite-700">
        <span>Naveed Akhtar, 42 years, Male</span>
        <span className="tabular-nums">BP 128/82</span>
        <span className="tabular-nums">28 Dec 2026</span>
      </div>
      <div className="px-6 pt-4 pb-6">
        <p className="text-lg font-semibold">Rx</p>
        <ol className="mt-1">
          {MEDICINES.map((medicine) => (
            <li key={medicine.name} className="border-b border-rule-subtle py-3 last:border-b-0">
              <p className="text-sm font-semibold">{medicine.name}</p>
              <div className="mt-0.5 grid grid-cols-2 items-baseline gap-5">
                <p className="text-xs text-graphite-700">{medicine.english}</p>
                <p dir="rtl" lang="ur" className="text-sm leading-relaxed">
                  {medicine.urdu}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex items-end justify-between text-xs text-graphite-700">
          <span>After 2 weeks (11 Jan 2027)</span>
          <span className="w-32 border-t border-graphite-700 pt-1 text-center">Dr. Sara Khan</span>
        </div>
      </div>
    </div>
  );
}
