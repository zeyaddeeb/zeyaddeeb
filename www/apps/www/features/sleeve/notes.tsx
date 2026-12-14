import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import { FACTS } from "./groove-data";
import { BACKWARD } from "./sky-data";

const PICTURES = 116;
const { galaxy } = BACKWARD;

const SOURCES = [
	{
		href: "https://science.nasa.gov/mission/voyager/golden-record-cover/",
		text: "NASA, The Golden Record Cover, on how the record should be played",
	},
	{
		href: "https://science.nasa.gov/image-detail/solar-location-map-30992503150-o/",
		text: "NASA, Solar Location Map, credited to Frank Drake",
	},
	{
		href: "https://boingboing.net/2017/09/05/how-to-decode-the-images-on-th.html",
		text: "Ron Barry (2017), How to decode the images on the Voyager Golden Record",
	},
	{
		href: "https://archive.org/details/voyager_images_384khz",
		text: "The sound of the picture section, the copy measured here",
	},
	{
		href: "https://www.johnstonsarchive.net/astro/pulsarmap.html",
		text: "W. R. Johnston, Reading the Pioneer/Voyager pulsar map",
	},
	{
		href: "https://www.planetary.org/articles/the-voyager-golden-records",
		text: "The Planetary Society, The Voyager Golden Records, on Ann Druyan’s recording",
	},
	{
		href: "https://aladin.cds.unistra.fr/hips/list",
		text: "Digitized Sky Survey 2, blue plates, served by CDS Strasbourg",
	},
	{
		href: "https://commons.wikimedia.org/wiki/File:Andromeda_Galaxy_(with_h-alpha).jpg",
		text: "Adam Evans, Andromeda Galaxy (with h-alpha), CC BY 2.0; cropped, turned and made gray",
	},
	{
		href: "https://commons.wikimedia.org/wiki/File:Voyager_Golden_Record_greeting_in_English.ogg",
		text: "The English greeting, public domain",
	},
];

export function Notes() {
	return (
		<div className="notes-grid">
			<Note title="Pictures in a groove" open>
				<p>
					The record holds {PICTURES} pictures as sound. Each one is drawn a
					line at a time, about 8.3 ms to a line, and nothing in the groove says
					that’s what the lines are. Wrap the sound at the right length and
					every line lands beside its neighbor. At almost any other length you
					get noise. The cover explains all this. Here the cover is gone.
				</p>
			</Note>

			<Note title="Could it be done blind?">
				<p>
					I wrote down seven predictions before testing. The solver knew nothing
					about lines or seconds, only to look for something that repeats. It
					found 8.30 ms, where the true length is 8.33, and speech, music, rain
					and whale song didn’t fool it. But I had asked for 80% of the record
					to agree on one length, and only about half did: it kept settling on
					two or four lines at once. One setting for the whole record failed
					too. The speed drifts by {FACTS.driftPercent}%, so each picture needs
					its own. The solver here was given a better rule afterward and works
					on one picture at a time.
				</p>
			</Note>

			<Note title="Picture 2 is backward">
				<p>
					It shows the Sun among 14 pulsars, with a photo of the Andromeda
					galaxy at the end of one line. I matched that photo to a sky survey,
					with the pictures turned so the digits read forward. As it sits it
					scores {galaxy.straight} out of 1. Mirrored, it scores{" "}
					{galaxy.mirrored}. The pulsar lines are mirrored too: on NASA’s copy
					of the drawing, the pulsars’ true directions fit about twice as well
					that way. The same map is on the cover the right way round.
				</p>
				<p>
					So the whole slide was flipped, not only the photo. NASA’s copy is
					flipped as well, so it probably happened before the recording. I found
					nobody who had mentioned it, which doesn’t mean nobody has. The four
					pictures after it all read forward.
				</p>
			</Note>

			<Note title="A better first picture">
				<p>
					The record opens with a circle so a finder can get the proportions
					right. But a circle looks the same in a mirror, so it can’t settle
					left and right. The cover had a better idea: it measures time with
					hydrogen, because a finder has hydrogen too. The sky works the same
					way. Andromeda is 2.5 million light-years off and our galaxy is about
					a hundred thousand across, so it looks nearly the same from anywhere
					in it.
				</p>
				<p>
					The version here is my guess at what Carl Sagan’s team might have
					chosen, not something they proposed. It’s a real photo, written into
					the groove with the record’s own line length, so you can play it and
					unfold it.
				</p>
			</Note>

			<Note title="Between the pictures">
				<p>
					Color pictures were recorded three times, through red, green and blue,
					which makes {FACTS.frames} recordings in all. A tape machine was
					stopped and started before each one. I could measure {FACTS.stops} of
					those stops. In {FACTS.compared} the other side of the record was
					clear enough to compare: one side’s clock jumps by about {FACTS.ownMs}{" "}
					ms while the other moves {FACTS.otherMs}, so each side was taped on
					its own pass.
				</p>
				<p>
					The beep comes {FACTS.waitMin} to {FACTS.waitMax} s after the tape
					starts, {FACTS.waitMean} on average. That’s what a hand on a button
					looks like, but it doesn’t prove one. The slow drift in speed is the
					same on both sides, so it belongs to a later machine.
				</p>
			</Note>

			<Note title="What it can’t tell you">
				<p>
					Nothing in this stretch gives the speed. The first copy I downloaded
					ran at half speed, and the solver had no way to notice. The rest of
					the record might help: one of its sounds is a pulsar, and a finder who
					knew which one could set the speed by it. The direction is easier.
					After every stop the tape shakes and then settles, and that only makes
					sense one way round.
				</p>
			</Note>

			<Note title="Is there a secret on it?" wide>
				<p>
					I looked for a hidden message in the picture section and found none.
					Nothing repeats at any other length, the pulses that start each line
					never break their pattern, and the quiet gaps share no signal. I
					didn’t check the music or inside the photos.
				</p>
				<p>
					There is one in plain sight, though. A track called Life Signs is Ann
					Druyan’s brain waves and heartbeat. Two days before it was recorded,
					she and Carl Sagan had told each other they were in love, and part of
					what she was thinking about was that. No cover would explain that one.
				</p>
			</Note>

			<Note title="Sources and credits" wide>
				<ul className="notes-sources">
					{SOURCES.map(({ href, text }) => (
						<li key={href}>
							<Out href={href}>{text}</Out>
						</li>
					))}
					<li>
						The pictures and recordings on the record belong to the people who
						made them. The circle is Jon Lomberg’s and the map is Frank Drake’s.
					</li>
				</ul>
			</Note>
		</div>
	);
}
