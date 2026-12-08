// Common areas from OpenStreetMap, shown immediately while live search runs.
export const INITIAL_AREAS = [
  ["Allama Iqbal Colony", "Faisalabad", 31.3854571, 73.0798517],
  ["Clifton", "Karachi", 24.8190552, 67.0262397],
  ["F-10", "Islamabad", 33.6918206, 73.0066844],
  ["G-8", "Islamabad", 33.6966781, 73.0508972],
  ["G-9", "Islamabad", 33.6914356, 73.0307196],
  ["G-11", "Islamabad", 33.6687238, 72.9987376],
  ["G-13", "Islamabad", 33.6514525, 72.9620722],
  ["Ghulam Muhammad Abad", "Faisalabad", 31.4454194, 73.0473995],
  ["Gulberg", "Lahore", 31.5119955, 74.3430178],
  ["Gulshan-e-Iqbal", "Karachi", 24.9067294, 67.0986573],
  ["Model Town", "Lahore", 31.483627, 74.3259916],
  ["Madina Town", "Faisalabad", 31.4211119, 73.1196858],
  ["North Nazimabad", "Karachi", 24.9424616, 67.0477185],
  ["Saddar", "Karachi", 24.859649, 67.0308157],
  ["Samanabad", "Lahore", 31.5395453, 74.3016998],
  ["Samanabad", "Faisalabad", 31.3873247, 73.0675951],
  ["Satellite Town", "Rawalpindi", 33.6384026, 73.0696929],
  ["Shah Faisal Colony 3 Number", "Karachi", 24.8813414, 67.1550422],
  ["Sohrab Goth", "Karachi", 24.9505443, 67.0897399],
].map(([name, city, lat, lng]) => {
  const label = `${name}, ${city}`;
  return { name, city, lat, lng, label, key: label.toLowerCase() };
});

export function matchesAreaPrefix(name, query) {
  const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const prefix = normalize(query.split(",")[0]);
  return Boolean(prefix && normalize(name).startsWith(prefix));
}
