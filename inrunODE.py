#!/usr/bin/python
from numpy import pi, sin, cos, tan, arcsin, arctan2, sqrt
import scipy.integrate as integrate
import numpy


class Inrun:
    def __init__(self, ylengthstr=25, runangle=30.*2.*pi/360., radius=30, flat=5,
                 radius2=20, takeoffAngle=25.*2.*pi/360., takeoffHeight=3):
        self.ylengthstr    = ylengthstr
        self.runangle      = runangle
        self.radius        = radius
        self.flat          = flat
        self.radius2       = radius2
        self.takeoffAngle  = takeoffAngle
        self.takeoffHeight = takeoffHeight

        self.steps = 69
        self.Time  = 16.0
        self.dt    = self.Time / self.steps  # consistent with Time
        self.D = 0.4
        self.g = 9.81
        self.m = 80
        self.C = 0.055
        self.A = self.D / self.m

        self.t  = numpy.zeros(self.steps)
        self.sx = numpy.zeros(self.steps)
        self.sy = numpy.zeros(self.steps)
        self.vx = numpy.zeros(self.steps)
        self.vy = numpy.zeros(self.steps)
        self.ax = numpy.zeros(self.steps)
        self.ay = numpy.zeros(self.steps)

    def rinnekulma(self, x):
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
        rk = self.rinnekulma(x)
        if rk >= self.runangle or -self.takeoffAngle >= rk or abs(rk) == 0:
            return 0
        elif rk < 0:
            return 1. / self.radius2
        else:
            return 1. / self.radius

    def f(self, u, time):
        vx, vy, sx, sy = u
        rk = self.rinnekulma(sx)
        ret_1 = (-sqrt(vx**2 + vy**2) * vx * self.A
                 + self.g * cos(rk) * sin(rk)
                 - self.g * self.C * cos(rk)**2
                 + sin(rk) * (vx**2 + vy**2) * self.invradius(sx)
                 - cos(rk) * self.C * (vx**2 + vy**2) * self.invradius(sx))
        ret_2 = (-self.g
                 - sqrt(vy**2 + vx**2) * vy * self.A
                 + self.g * cos(rk)**2
                 + self.g * self.C * cos(rk) * sin(rk)
                 + cos(rk) * (vx**2 + vy**2) * self.invradius(sx)
                 + sin(rk) * self.C * (vx**2 + vy**2) * self.invradius(sx))
        ret_3 = vx
        ret_4 = vy
        return [ret_1, ret_2, ret_3, ret_4]

    def ratkaise(self):
        tt = numpy.linspace(0, self.Time, num=self.steps, endpoint=False)
        alkuarvot = [0, 0, 0, 0]
        u = integrate.odeint(self.f, alkuarvot, tt)
        self.vx, self.vy, self.sx, self.sy = u.T
        return u

    def takeoff2(self, _depth=0):
        if _depth > 5:
            raise RuntimeError("takeoff2: simulation failed to reach takeoff after extending time")
        kode = 1
        while self.rinnekulma(self.sx[kode]) > -self.takeoffAngle and kode + 3 < self.steps:
            kode += 1
            if (self.sy[kode] + self.ylengthstr + (self.radius - cos(self.runangle) * self.radius) > self.takeoffHeight
                    and self.rinnekulma(self.sx[kode]) < 0):
                break
            if kode == self.steps - 1:
                self.Time += 3
                self.dt = self.Time / self.steps
                self.ratkaise()
                return self.takeoff2(_depth + 1)

        while self.sy[kode] + self.ylengthstr + (self.radius - cos(self.runangle) * self.radius) < self.takeoffHeight:
            kode += 1
            if kode >= self.steps - 1:
                self.Time += 3
                self.dt = self.Time / self.steps
                self.ratkaise()
                return self.takeoff2(_depth + 1)

        return kode
