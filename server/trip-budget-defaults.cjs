const tripId = 'florida-royal-caribbean-2027';

const settings = {
  tripId,
  tripName: 'Florida & Royal Caribbean 2027',
  startDate: '2027-03-24',
  flightDate: '2027-03-24',
  flightTime: '15:13',
  flightAirline: 'American Airlines',
  flightOrigin: 'Port of Spain',
  flightDestination: 'Miami',
  cruiseName: 'Radiance of the Seas',
  cruiseStart: '2027-03-26',
  cruiseEnd: '2027-04-03',
  travelerCount: 3,
  exchangeRate: 6.8,
  contingencyPercent: 20
};

const items = [
  { id: 'flight-pos-mia', category: 'Flights', name: 'POS to Miami airfare', date: 'Mar 24', amountCents: 27300, basis: 'per_person', included: true, note: '' },
  { id: 'flight-mco-pos', category: 'Flights', name: 'Orlando to Miami to POS airfare', date: 'Apr 4', amountCents: 22700, basis: 'per_person', included: true, note: '' },
  { id: 'checked-baggage', category: 'Flights', name: 'Checked baggage', date: 'Both flight legs', amountCents: 0, basis: 'group', included: false, note: '' },
  { id: 'seat-selection', category: 'Flights', name: 'Seat selection', date: 'Both flight legs', amountCents: 0, basis: 'group', included: false, note: '' },
  { id: 'hotel-miami', category: 'Accommodation', name: 'Miami hotel', date: 'Mar 24', amountCents: 15000, basis: 'group', included: true, note: 'Breakfast included for all 3 adults. Confirm taxes and fees.' },
  { id: 'hotel-tampa', category: 'Accommodation', name: 'Tampa hotel', date: 'Mar 25', amountCents: 15000, basis: 'group', included: true, note: 'Breakfast included for all 3 adults. Confirm taxes and fees.' },
  { id: 'hotel-orlando', category: 'Accommodation', name: 'Orlando hotel', date: 'Apr 3', amountCents: 17500, basis: 'group', included: true, note: 'Breakfast included for all 3 adults. Confirm taxes and fees.' },
  { id: 'rental-car', category: 'Ground transportation', name: 'Miami to Tampa rental car', date: 'Mar 24–26', amountCents: 20000, basis: 'group', included: true, note: '' },
  { id: 'gas', category: 'Ground transportation', name: 'Gas', date: 'Mar 24–26', amountCents: 6500, basis: 'group', included: true, note: '' },
  { id: 'tolls', category: 'Ground transportation', name: 'Tolls', date: 'Mar 24–26', amountCents: 3500, basis: 'group', included: true, note: '' },
  { id: 'tampa-orlando', category: 'Ground transportation', name: 'Tampa port to Orlando transfer', date: 'Apr 3', amountCents: 15000, basis: 'group', included: true, note: '' },
  { id: 'orlando-local', category: 'Ground transportation', name: 'Orlando local transport / parking', date: 'Apr 3–4', amountCents: 6000, basis: 'group', included: true, note: '' },
  { id: 'cruise-gratuities', category: 'Cruise', name: 'Cruise gratuities', date: 'Mar 26–Apr 3', amountCents: 14800, basis: 'per_person', included: true, note: '' },
  { id: 'food-miami-dinner', category: 'Food & drinks', name: 'Miami arrival dinner', date: 'Mar 24', amountCents: 12000, basis: 'group', included: true, note: '' },
  { id: 'food-miami-lunch', category: 'Food & drinks', name: 'Miami lunch', date: 'Mar 25', amountCents: 10500, basis: 'group', included: true, note: '' },
  { id: 'food-tampa-dinner', category: 'Food & drinks', name: 'Tampa dinner', date: 'Mar 25', amountCents: 10500, basis: 'group', included: true, note: '' },
  { id: 'food-orlando-apr3', category: 'Food & drinks', name: 'Orlando meals', date: 'Apr 3', amountCents: 15000, basis: 'group', included: true, note: '' },
  { id: 'food-orlando-apr4', category: 'Food & drinks', name: 'Orlando breakfast / airport food', date: 'Apr 4', amountCents: 4500, basis: 'group', included: true, note: '' },
  { id: 'food-snacks', category: 'Food & drinks', name: 'Snacks / refreshments', date: 'Trip', amountCents: 12000, basis: 'group', included: true, note: '' },
  { id: 'sightseeing-total', category: 'Sightseeing & activities', name: 'Sightseeing & activities', date: 'Trip', amountCents: 36000, basis: 'group', included: true, note: '' },
  { id: 'unexpected', category: 'Individual preferences', name: 'Unexpected expenses', date: 'Trip', amountCents: 7500, basis: 'group', scope: 'individual', included: true, note: '' },
  { id: 'mall-shopping', category: 'Individual preferences', name: 'Mall shopping', date: 'Trip', amountCents: 30000, basis: 'group', scope: 'individual', included: true, note: '' },
  { id: 'small-purchases', category: 'Individual preferences', name: 'Souvenirs', date: 'Trip', amountCents: 5000, basis: 'group', scope: 'individual', included: true, note: '' },
  { id: 'cruise-excursions', category: 'Cruise excursions', name: 'Shore excursions', date: 'Mar 27–Apr 3', amountCents: 45000, basis: 'group', included: true, note: '' },
  { id: 'port-day-spending', category: 'Port-day spending', name: 'Local transportation, food, drinks and shopping ashore', date: 'Mar 27–Apr 3', amountCents: 18000, basis: 'group', included: true, note: '' },
  { id: 'travel-essentials', category: 'Travel essentials', name: 'Toiletries, sunscreen, medication, adapters, laundry and other essentials', date: 'Before / during trip', amountCents: 12000, basis: 'group', included: true, note: '' }
];

module.exports = { tripId, settings, items };
