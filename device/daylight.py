"""Approximate London sunrise and sunset in UTC using NOAA solar equations, and the daily photo time."""
import datetime as dt
import random
from functools import lru_cache
from math import acos, cos, isfinite, radians, sin, tan, degrees, tau

from zoneinfo import ZoneInfo

LONDON = ZoneInfo("Europe/London")


@lru_cache(maxsize=4)
def london_daylight(day):
    year_days = (dt.date(day.year + 1, 1, 1) - dt.date(day.year, 1, 1)).days
    angle = tau * (day.timetuple().tm_yday - 1) / year_days
    equation = 229.18 * (0.000075 + 0.001868*cos(angle) - 0.032077*sin(angle)
                         - 0.014615*cos(2*angle) - 0.040849*sin(2*angle))
    declination = (0.006918 - 0.399912*cos(angle) + 0.070257*sin(angle)
                   - 0.006758*cos(2*angle) + 0.000907*sin(2*angle)
                   - 0.002697*cos(3*angle) + 0.00148*sin(3*angle))
    latitude = radians(51.5074)
    hour_angle = degrees(acos(cos(radians(90.833))/(cos(latitude)*cos(declination))
                              - tan(latitude)*tan(declination)))
    noon = 720 - 4*(-0.1278) - equation
    midnight = dt.datetime.combine(day, dt.time(), tzinfo=dt.timezone.utc)
    return (midnight + dt.timedelta(minutes=noon - 4*hour_angle),
            midnight + dt.timedelta(minutes=noon + 4*hour_angle))


class Daylight:
    def __init__(self, config):
        margin = float(config.get("daylight_margin_minutes", 0))
        if not isfinite(margin) or not -120 <= margin <= 120:
            raise ValueError("daylight_margin_minutes must be between -120 and 120")
        self.margin = dt.timedelta(minutes=margin)

    def bounds(self, day):
        sunrise, sunset = london_daylight(day)
        return sunrise + self.margin, sunset - self.margin

    def allows(self, now):
        now = now.astimezone(dt.timezone.utc)
        start, end = self.bounds(now.date())
        return start <= now < end


def _clock(value):
    return dt.datetime.strptime(value, "%H:%M").time()


class DailyPhoto:
    """One non-motion photo per London day at a random time inside a local-time window.

    With a Daylight gate, the time is picked from the part of the window the gate allows.
    """

    def __init__(self, config, last_date=None, rng=random, daylight=None):
        window = config.get("daily_photo", {})
        self.start, self.end = _clock(window.get("start", "08:00")), _clock(window.get("end", "15:00"))
        if self.start >= self.end:
            raise ValueError("daily_photo start must be before end")
        self.rng = rng
        self.daylight = daylight
        self.done = last_date
        self.day = None
        self.target = None

    def due(self, now):
        local = now.astimezone(LONDON)
        day = local.date().isoformat()
        if day != self.day:
            self.day = day
            end = dt.datetime.combine(local.date(), self.end, tzinfo=LONDON)
            earliest = max(local, dt.datetime.combine(local.date(), self.start, tzinfo=LONDON))
            if self.daylight is not None:
                light_start, light_end = self.daylight.bounds(local.date())
                earliest, end = max(earliest, light_start), min(end, light_end)
            seconds = (end - earliest).total_seconds()
            # Nothing left of today's window: no photo until tomorrow.
            self.target = earliest + dt.timedelta(seconds=self.rng.uniform(0, seconds)) if seconds > 0 else None
        return self.done != day and self.target is not None and local >= self.target

    def day_of(self, now):
        return now.astimezone(LONDON).date().isoformat()

    def taken(self, now):
        self.done = self.day_of(now)
        return self.done

    def retry(self, now, seconds=60):
        self.target = now.astimezone(LONDON) + dt.timedelta(seconds=seconds)
