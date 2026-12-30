// What each field of a record is called on screen.

const LABELS = {
  date: 'Date', aircraftId: 'Aircraft', from: 'From', to: 'To', dayLdg: 'Day landings', nightLdg: 'Night landings',
  nightFullStop: 'Night full stops', approaches: 'Approaches', holding: 'Holding', tracking: 'Tracking',
  total: 'Total', night: 'Night', pic: 'PIC', sic: 'SIC', safety: 'Safety pilot', actInst: 'Actual instrument',
  simInst: 'Simulated instrument', dual: 'Instruction received', cfi: 'Instruction given', solo: 'Solo as typed',
  instructorIds: 'Instructors',
  studentIds: 'Students', safetyPilotIds: 'Safety pilot name',
  student: 'Student', instructor: 'Instructor', safetyPilot: 'Safety pilot', passengers: 'Passengers', notes: 'Notes', correction: 'Correction', note: 'Note', tail: 'Tail number',
  model: 'Model', category: 'Category', rg: 'Retractable gear', hp: 'High performance', tw: 'Tailwheel',
  annualDate: 'Annual', ifrCertDate: 'IFR certification', code: 'Code', name: 'Name', state: 'State',
  lat: 'Latitude', lon: 'Longitude', aliases: 'Other codes', birthDate: 'Birth date', medicalDate: 'Medical date',
  medicalClass: 'Medical class', flightReviewDate: 'Flight review', ipcDate: 'IPC date',
  instrumentConfirmedDate: 'Instrument current date typed earlier (no longer counts)', cfiExpires: 'CFI recent experience: current through',
  cfiRenewedDate: 'Last CFI renewal', cfiRenewedHow: 'How renewed',
  certificates: 'Certificates', ratings: 'Ratings', endorsements: 'Endorsements',
  // The extra details of a flight.
  etd: 'Planned departure (UTC)', timeOut: 'Time out (UTC)', timeOff: 'Time off (UTC)', timeOn: 'Time on (UTC)',
  timeIn: 'Time in (UTC)',
  onDuty: 'On duty (UTC)', offDuty: 'Off duty (UTC)', route: 'Route', picName: 'PIC name', studentName: 'Student name',
  instructorName: 'Instructor name', instructorCert: 'Instructor certificate',
  instructorCertExpires: 'Instructor certificate expiry', squawks: 'Squawks', instructorNotes: 'Instructor comments',
  operator: 'Operator', hobbsOut: 'Hobbs out', hobbsIn: 'Hobbs in', tachOut: 'Tach out', tachIn: 'Tach in',
  ete: 'Planned time en route', picus: 'PICUS', ifr: 'IFR time', examiner: 'Examiner time', nvg: 'Night vision time',
  simTime: 'Simulator time', groundReceived: 'Ground instruction received', groundGiven: 'Ground instruction given',
  legs: 'Legs', distance: 'Distance (NM)', dayTo: 'Day takeoffs', nightTo: 'Night takeoffs',
  dayTowerTo: 'Day takeoffs, towered', dayFullStop: 'Day full stops', dayTouchGo: 'Day touch-and-goes',
  dayTowerFullStop: 'Day full stops, towered', nvgOps: 'Night vision operations', holds: 'Holds', expenses: 'Expenses',
  fuel: 'Fuel', fuelPlanned: 'Fuel planned', fuelRemaining: 'Fuel remaining', fuelIn: 'Fuel in', fuelOut: 'Fuel out',
  fuelAdded: 'Fuel added', oilLevel: 'Oil level', oilAdded: 'Oil added', maxAltitude: 'Maximum altitude (ft)',
  avgSpeed: 'Average speed (kt)', maxSpeed: 'Maximum speed (kt)', multiPilot: 'Multi-pilot',
  flightReview: 'Counts as flight review', ipc: 'Counts as IPC', checkride: 'Checkride', faa6158: '61.58 check',
  nvgProficiency: 'Night vision proficiency check', approachList: 'Approach list', crew: 'People aboard',
  custom: 'Other columns', imported: 'Imported entry',
  // The extra details of an aircraft.
  typeCode: 'Type code', make: 'Make', easaCategory: 'EASA category', easaClass: 'EASA class',
  tccaCategory: 'TCCA category', tccaClass: 'TCCA class', faaSimType: 'FAA simulator type',
  easaSimType: 'EASA simulator type', tccaSimType: 'TCCA simulator type', engineType: 'Engine type', year: 'Year',
  engineCount: 'Engines', costPerHour: 'Cost per hour', complex: 'Complex', taa: 'Technically advanced',
  pressurized: 'Pressurized', efis: 'EFIS', military: 'Military', large: 'Large', faaTypeRating: 'FAA type rating',
  easaTypeRating: 'EASA type rating', easaComplex: 'EASA complex', easaHp: 'EASA high performance',
  tccaComplex: 'TCCA complex', tccaHp: 'TCCA high performance',
};

export const labelOf = key => LABELS[key] ?? key;

// "Make “Sample”" or "Complex No", for naming what was typed and could not be stored.
export const typedText = (key, value) => (
  `${labelOf(key)} ${typeof value === 'boolean' ? (value ? 'Yes' : 'No')
    : `“${Array.isArray(value) ? value.join(', ') : value}”`}`);
