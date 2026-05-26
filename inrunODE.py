import logging
from numpy import pi, sin, cos, tan, arcsin, arctan2, sqrt
import scipy.integrate as integrate
import numpy


class Inrun:
    def __init__(self, ylengthstr=25, runangle=30.*2.*pi/360., radius=30, flat=5,
                 radius2=20, takeoffAngle=25.*2.*pi/360., takeoffHeight=3):
        self.ylengthstr = ylengthstr
        self.runangle = runangle
        self.radius = radius
        self.flat = flat
        self.radius2 = radius2
        self.takeoffAngle = takeoffAngle
        self.takeoffHeight = takeoffHeight
        self.steps = 69
        self.Time = 16.0
        self.D = .4
        self.g = 9.81
        self.m = 80
        self.C = .055

        self.t = numpy.zeros(self.steps)
        self.sx = numpy.zeros(self.steps)
        self.sy = numpy.zeros(self.steps)
        self.vx = numpy.zeros(self.steps)
        self.vy = numpy.zeros(self.steps)
        self.ax = numpy.zeros(self.steps)
        self.ay = numpy.zeros(self.steps)

    @property
    def A(self):
        return self.D / self.m

    def rinnekulma(self, x):
        """Return slope angle (radians) at horizontal position x."""
        if tan(self.runangle) * x < self.ylengthstr:
            return self.runangle
        elif x <= (self.ylengthstr / tan(self.runangle) + self.radius * sin(self.runangle)):
            return arcsin(((self.ylengthstr / tan(self.runangle) + self.radius * sin(self.runangle)) - x) / self.radius)
        elif x < ((self.ylengthstr / tan(self.runangle) + self.radius * sin(self.runangle)) + self.flat):
            return 0
        elif x < ((self.ylengthstr / tan(self.runangle) + self.radius * sin(self.runangle)) + self.flat + self.radius2 * sin(self.takeoffAngle)):
            return -arcsin((x - (self.ylengthstr / tan(self.runangle) + self.radius * sin(self.runangle)) - self.flat) / self.radius2)
        else:
            return -self.takeoffAngle

    def invradius(self, x):
        """Return inverse radius at x for normal-force correction in transitions."""
        angle = self.rinnekulma(x)
        if angle >= self.runangle or -self.takeoffAngle >= angle or abs(angle) == 0:
            return 0
        elif angle < 0:
            return 1. / self.radius2
        else:
            return 1. / self.radius

    def f(self, u, time):
        vx, vy, sx, sy = u
        rk = self.rinnekulma(sx)
        dvx = (-sqrt(vx**2 + vy**2) * vx * self.A
               + self.g * cos(rk) * sin(rk)
               - self.g * self.C * cos(rk) * cos(rk)
               + sin(rk) * (vx**2 + vy**2) * self.invradius(sx)
               - cos(rk) * self.C * (vx**2 + vy**2) * self.invradius(sx))
        dvy = (-self.g
               - sqrt(vy**2 + vx**2) * vy * self.A
               + self.g * cos(rk) * cos(rk)
               + self.g * self.C * cos(rk) * sin(rk)
               + cos(rk) * (vx**2 + vy**2) * self.invradius(sx)
               + sin(rk) * self.C * (vx**2 + vy**2) * self.invradius(sx))
        return [dvx, dvy, vx, vy]

    def ratkaise(self):
        tt = numpy.linspace(0, self.Time, num=self.steps, endpoint=False)
        u = integrate.odeint(self.f, [0, 0, 0, 0], tt)
        self.vx, self.vy, self.sx, self.sy = u.T
        return u

    def takeoff2(self):
        """Locate and return the array index of the takeoff point."""
        for _ in range(10):
            kode = 1
            needs_more_time = False

            while kode + 3 < self.steps:
                slope = self.rinnekulma(self.sx[kode])
                if slope <= -self.takeoffAngle:
                    break
                height_check = self.sy[kode] + self.ylengthstr + (self.radius - cos(self.runangle) * self.radius)
                if height_check > self.takeoffHeight and slope < 0:
                    logging.warning("takeoffHeight reached before target angle — consider adjusting parameters")
                    break
                kode += 1
            else:
                needs_more_time = True

            if needs_more_time:
                logging.debug("simulation too short for angle, extending Time by 3s")
                self.Time += 3
                self.ratkaise()
                continue

            while kode < self.steps - 1:
                height_check = self.sy[kode] + self.ylengthstr + (self.radius - cos(self.runangle) * self.radius)
                if height_check >= self.takeoffHeight:
                    break
                kode += 1
            else:
                logging.debug("simulation too short for height, extending Time by 3s")
                self.Time += 3
                self.ratkaise()
                continue

            logging.debug("takeoff at index %d, sy=%.2f", kode, self.sy[kode])
            return kode

        raise RuntimeError("takeoff2: failed to locate takeoff after 10 time extensions")
