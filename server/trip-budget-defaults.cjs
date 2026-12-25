const tripId = 'florida-royal-caribbean-2027';

const settings = {
  tripId,
  tripName: 'Florida & Royal Caribbean 2027',
  startDate: '2027-03-24',
  flightDate: '2027-03-24',
  flightTime: '09:10',
  cruiseName: 'Radiance of the Seas',
  cruiseStart: '2027-03-26',
  cruiseEnd: '2027-04-03',
  travelerCount: 3,
  exchangeRate: 6.8,
  contingencyPercent: 10
};

const items = [
  { id: 'flight-pos-mia', category: 'Flights', name: 'POS to Miami airfare', date: 'Mar 24', amountCents: 31779, basis: 'per_person', included: true, note: 'Direct BW 484. Lite fare; shown amount is per person.' },
  { id: 'flight-mco-pos', category: 'Flights', name: 'Orlando to POS airfare', date: 'Apr 5', amountCents: 36050, basis: 'group', included: true, note: 'Provisional: screenshot said one-way price for all passengers, but passenger count was unclear. Confirm before relying on total.' },
  { id: 'checked-baggage', category: 'Flights', name: 'Checked baggage', date: 'Both flight legs', amountCents: 0, basis: 'group', included: false, note: 'TBD. Lite fare shows no checked bags; add once fees are confirmed.' },
  { id: 'seat-selection', category: 'Flights', name: 'Seat selection', date: 'Both flight legs', amountCents: 0, basis: 'group', included: false, note: 'TBD. Optional; add if seats are selected.' },
  { id: 'hotel-miami', category: 'Accommodation', name: 'Miami hotel', date: 'Mar 24', amountCents: 15000, basis: 'group', included: true, note: 'One night, three adults. Estimate; verify taxes and fees.' },
  { id: 'hotel-tampa', category: 'Accommodation', name: 'Tampa hotel', date: 'Mar 25', amountCents: 15000, basis: 'group', included: true, note: 'One night, three adults. Estimate; verify taxes and fees.' },
  { id: 'hotel-orlando', category: 'Accommodation', name: 'Orlando hotel', date: 'Apr 3–5', amountCents: 35000, basis: 'group', included: true, note: 'Two-night allowance; target near International Drive / ICON Park.' },
  { id: 'rental-car', category: 'Ground transportation', name: 'Miami to Tampa rental car', date: 'Mar 24–26', amountCents: 20000, basis: 'group', included: true, note: 'Estimate including taxes and one-way fee. Confirm the Tampa return branch and cruise-terminal shuttle.' },
  { id: 'gas', category: 'Ground transportation', name: 'Gas', date: 'Mar 24–26', amountCents: 6500, basis: 'group', included: true, note: 'Allowance for Miami to Tampa drive.' },
  { id: 'tolls', category: 'Ground transportation', name: 'Tolls', date: 'Mar 24–26', amountCents: 3500, basis: 'group', included: true, note: 'Estimate; depends on route and rental toll program.' },
  { id: 'tampa-orlando', category: 'Ground transportation', name: 'Tampa port to Orlando transfer', date: 'Apr 3', amountCents: 15000, basis: 'group', included: true, note: 'Shuttle or bus allowance for three; confirm pickup, schedule, and price.' },
  { id: 'orlando-mco', category: 'Ground transportation', name: 'Orlando hotel to MCO transfer', date: 'Apr 5', amountCents: 4000, basis: 'group', included: true, note: 'Group estimate.' },
  { id: 'orlando-local', category: 'Ground transportation', name: 'Orlando local transport / parking', date: 'Apr 3–5', amountCents: 6000, basis: 'group', included: true, note: 'Rideshare, local transport, or parking allowance.' },
  { id: 'cruise-gratuities', category: 'Cruise', name: 'Cruise gratuities', date: 'Mar 26–Apr 3', amountCents: 14800, basis: 'per_person', included: true, note: 'Planning estimate: $18.50 per person per night for eight nights. Confirm current rate and prepayment status.' },
  { id: 'food-miami-dinner', category: 'Food & drinks', name: 'Miami arrival dinner', date: 'Mar 24', amountCents: 6000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-miami-breakfast', category: 'Food & drinks', name: 'Miami breakfast', date: 'Mar 25', amountCents: 3000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-miami-lunch', category: 'Food & drinks', name: 'Miami lunch', date: 'Mar 25', amountCents: 6000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-tampa-dinner', category: 'Food & drinks', name: 'Tampa dinner', date: 'Mar 25', amountCents: 6000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-tampa-breakfast', category: 'Food & drinks', name: 'Tampa breakfast', date: 'Mar 26', amountCents: 3000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-orlando-apr3', category: 'Food & drinks', name: 'Orlando meals', date: 'Apr 3', amountCents: 7500, basis: 'group', included: true, note: 'Allowance outside cruise meals.' },
  { id: 'food-orlando-apr4', category: 'Food & drinks', name: 'Orlando meals', date: 'Apr 4', amountCents: 7500, basis: 'group', included: true, note: 'Allowance outside cruise meals.' },
  { id: 'food-orlando-apr5', category: 'Food & drinks', name: 'Orlando breakfast', date: 'Apr 5', amountCents: 3000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'food-snacks', category: 'Food & drinks', name: 'Snacks / refreshments', date: 'Trip', amountCents: 3000, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'south-beach', category: 'Sightseeing', name: 'South Beach / Ocean Drive', date: 'Mar 24', amountCents: 2000, basis: 'group', included: true, note: 'Small-purchase allowance.' },
  { id: 'bayside', category: 'Sightseeing', name: 'Bayside Marketplace / optional boat tour', date: 'Mar 25', amountCents: 6000, basis: 'group', included: true, note: 'Optional boat-tour allowance.' },
  { id: 'miami-parking', category: 'Sightseeing', name: 'Miami parking', date: 'Mar 24–25', amountCents: 2000, basis: 'group', included: true, note: 'Allowance.' },
  { id: 'tampa-sightseeing', category: 'Sightseeing', name: 'Tampa sightseeing', date: 'Mar 25', amountCents: 0, basis: 'group', included: true, note: 'Free / scenic stops planned.' },
  { id: 'icon-park', category: 'Sightseeing', name: 'ICON Park / Orlando attractions', date: 'Apr 3–4', amountCents: 6000, basis: 'group', included: true, note: 'Allowance; attraction tickets may cost more.' },
  { id: 'disney-springs', category: 'Sightseeing', name: 'Disney Springs', date: 'Apr 4', amountCents: 0, basis: 'group', included: true, note: 'No theme-park admission planned.' },
  { id: 'orlando-activities', category: 'Sightseeing', name: 'Orlando miscellaneous activities', date: 'Apr 4', amountCents: 2000, basis: 'group', included: true, note: 'Allowance.' },
  { id: 'unexpected', category: 'Miscellaneous', name: 'Unexpected expenses', date: 'Trip', amountCents: 7500, basis: 'group', included: true, note: 'Group allowance.' },
  { id: 'small-purchases', category: 'Miscellaneous', name: 'Small purchases', date: 'Trip', amountCents: 5000, basis: 'group', included: true, note: 'Group allowance.' }
];

module.exports = { tripId, settings, items };
