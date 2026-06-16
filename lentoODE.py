#!/usr/bin/python
from numpy import pi, sin, cos, sqrt
import scipy.integrate as integrate
import numpy


class Lento:
    def __init__(self, sxalku=0, syalku=0, vxalku=7, vyalku=5, steps=20, time=4.5):
        self.steps = steps
        self.Time = time
        self.dt = self.Time / self.steps
        self.D = 0.4
        self.g = 9.81
        self.m = 80
        self.C = 0.055
        self.A = self.D / self.m
        self.sxalku = sxalku
        self.syalku = syalku
        self.vxalku = vxalku
        self.vyalku = vyalku

        self.t  = numpy.zeros(self.steps)
        self.sx = numpy.zeros(self.steps)
        self.sy = numpy.zeros(self.steps)
        self.vx = numpy.zeros(self.steps)
        self.vy = numpy.zeros(self.steps)
        self.ax = numpy.zeros(self.steps)
        self.ay = numpy.zeros(self.steps)

        self.vx[0] = vxalku
        self.vy[0] = vyalku
        self.sx[0] = sxalku
        self.sy[0] = syalku

        for i in range(len(self.t) - 1):
            self.t[i+1]  = self.t[i] + self.dt
            self.ax[i+1] = -sqrt(self.vx[i]**2 + self.vy[i]**2) * self.vx[i] * self.A
            self.ay[i+1] = -self.g - sqrt(self.vy[i]**2 + self.vx[i]**2) * self.vy[i] * self.A
            self.vx[i+1] = self.dt * self.ax[i+1] + self.vx[i]
            self.vy[i+1] = self.dt * self.ay[i+1] + self.vy[i]
            self.sx[i+1] = self.dt * self.vx[i+1] + self.sx[i]
            self.sy[i+1] = self.dt * self.vy[i+1] + self.sy[i]

    def f(self, u, time):
        vx, vy, sx, sy = u
        ret_1 = -sqrt(vx**2 + vy**2) * vx * self.A
        ret_2 = -self.g - sqrt(vy**2 + vx**2) * vy * self.A
        ret_3 = vx
        ret_4 = vy
        return [ret_1, ret_2, ret_3, ret_4]

    def ratkaise(self, sxalku=0, syalku=0, vxalku=7, vyalku=5):
        tt = numpy.linspace(0, self.Time, num=self.steps, endpoint=False)
        alkuarvot = [vxalku, vyalku, sxalku, syalku]
        u = integrate.odeint(self.f, alkuarvot, tt)
        self.vx, self.vy, self.sx, self.sy = u.T
        return u
