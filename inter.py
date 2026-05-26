import scipy.interpolate as interpolate
import numpy as np


def osuma(lento, alastulo):
    """Return index into lento arrays where flight path first intersects the landing surface."""
    p2 = interpolate.CubicSpline(np.array(alastulo.xx, dtype=float),
                                 np.array(alastulo.yy, dtype=float))
    for val in range(len(lento.sy)):
        if lento.sy[val] < p2(lento.sx[val]):
            return val
    return len(lento.sx)


def impact_speed(osuma_idx, lento, alastulo):
    """Return speed (m/s) perpendicular to the landing slope at the impact point.

    Uses the slope derivative at impact to decompose the velocity vector into
    tangential (along slope) and normal (into slope) components; returns the
    normal magnitude.  Returns None when the flight never hits the landing zone.
    """
    if osuma_idx >= len(lento.sx):
        return None
    p2 = interpolate.CubicSpline(np.array(alastulo.xx, dtype=float),
                                 np.array(alastulo.yy, dtype=float))
    dydx = float(p2.derivative()(lento.sx[osuma_idx]))
    vx = lento.vx[osuma_idx]
    vy = lento.vy[osuma_idx]
    # Normal to slope (y = f(x)) pointing away from surface: n = (-dydx, 1)/|...|
    # Normal velocity component = v · n; negative = into slope → take abs.
    return abs((vy - vx * dydx) / np.sqrt(dydx**2 + 1))
