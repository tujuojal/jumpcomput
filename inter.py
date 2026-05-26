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
